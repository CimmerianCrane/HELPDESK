import type { JobStatus, Prisma } from '@prisma/client'
import { z } from 'zod'
import { db, type Tx } from '@/lib/db'
import { templateSchema } from '@/lib/templates/schema'
import { parseInput } from '@/lib/validation/parse'
import { reportSubmitSchema, safeToOperateCode } from '@/lib/validation/reports'
import { withAudit, type AuditLogger } from '@/server/audit/audit'
import { ForbiddenError, NotFoundError, RuleError, ValidationError } from '@/server/auth/errors'
import { assertCan, can } from '@/server/auth/permissions'
import { jobReadWhere, reportReadWhere } from '@/server/auth/scope'
import type { AuthContext } from '@/server/auth/types'
import { issuePartForReport } from '@/server/inventory/parts'
import { shouldCompleteOnReport } from '@/server/jobs/status'
import { checklistForJob } from '@/server/templates/checklist'

/**
 * Submitting a report from the phone (slice 8).
 *
 * The shape is fixed before anything is written:
 *
 *  - the template and the checklist are derived from the **job**, not from the phone, so a crafted
 *    payload cannot pick a different one;
 *  - the phone's rendered template version must still be current, because `Report.data` is validated
 *    against the version stored with the report (CLAUDE.md rule 5);
 *  - the report id comes from the phone, so a replayed upload can be recognised instead of creating a
 *    second visit record.
 *
 * The idempotency receipt itself is written by `applyTechSync` in this same transaction, which is
 * why this module exposes both the standalone `submitReport` and the transaction-taking `applyReport`.
 */

const SEVERITIES = {
  Critical: 'CRITICAL',
  Major: 'MAJOR',
  Minor: 'MINOR',
  Observation: 'OBSERVATION',
} as const

export interface ReportSummary {
  reportId: string
  status: 'SUBMITTED'
  submittedAt: string
}

const envelopeSchema = z.object({
  jobId: z.string().min(1).max(64),
  craneId: z.string().min(1).max(64),
})

/** Item codes the phone answered, from either half of a checklist line. */
function submittedAnswerCodes(raw: unknown): string[] {
  if (!raw || typeof raw !== 'object') return []
  const record = raw as Record<string, unknown>
  return [record.checklist, record.grades].flatMap((entry) =>
    entry && typeof entry === 'object' ? Object.keys(entry) : [],
  )
}

/** The job as the report needs it, already narrowed to the caller's scope. */
async function reportJob(context: AuthContext, tx: Tx, jobId: string) {
  const reportJobRow = await tx.job.findFirst({
    where: { id: jobId, ...jobReadWhere(context) },
    select: {
      id: true,
      number: true,
      status: true,
      jobType: {
        select: {
          id: true,
          name: true,
          isServiceReport: true,
          defaultReportTemplateId: true,
          defaultChecklistTemplateId: true,
        },
      },
      cranes: { select: { craneId: true, crane: { select: { type: true } } } },
    },
  })
  // Not found and not yours are the same answer for a technician's phone.
  if (!reportJobRow) throw new NotFoundError('No such job.')
  return reportJobRow
}

/**
 * Marks the job completed when the report being written is the last one outstanding.
 *
 * Written inline rather than through `transitionJob`: a technician holds `report.submit` but not
 * `job.transition`, `job.read.all` or `schedule.manage`, all of which `transitionJob` asserts. This
 * is the same shape `dispatchJob` and report approval use — a status write, a history row and an
 * audit entry inside the caller's transaction.
 *
 * DISPATCHED is walked through IN_PROGRESS first: there is no DISPATCHED → COMPLETED move, and the
 * pair is what a technician physically did. The decision itself is in `shouldCompleteOnReport`.
 */
async function completeJobIfLastReport(
  context: AuthContext,
  tx: Tx,
  log: AuditLogger,
  job: { id: string; number: string; status: string; cranes: Array<{ craneId: string }> },
): Promise<void> {
  const craneIds = job.cranes.map((entry) => entry.craneId).filter(Boolean)
  // Nothing to count, or a job that is not at the field stage.
  if (craneIds.length === 0) return
  if (job.status !== 'DISPATCHED' && job.status !== 'IN_PROGRESS') return

  // Read-your-writes: the report just created is in this transaction, so it counts.
  const reports = await tx.report.findMany({
    where: {
      jobId: job.id,
      craneId: { in: craneIds },
      status: { in: ['SUBMITTED', 'APPROVED', 'AMENDED'] },
    },
    select: { craneId: true },
  })
  const reportedCraneIds = reports.map((row) => row.craneId)
  if (!shouldCompleteOnReport(job.status as JobStatus, craneIds, reportedCraneIds)) return

  const now = new Date()
  let status = job.status as 'DISPATCHED' | 'IN_PROGRESS'
  if (status === 'DISPATCHED') {
    await tx.job.update({ where: { id: job.id }, data: { status: 'IN_PROGRESS', onSiteAt: now } })
    await tx.jobStatusHistory.create({
      data: {
        jobId: job.id,
        fromStatus: 'DISPATCHED',
        toStatus: 'IN_PROGRESS',
        reason: 'Report submitted from the field.',
        changedById: context.userId,
      },
    })
    status = 'IN_PROGRESS'
  }

  await tx.job.update({ where: { id: job.id }, data: { status: 'COMPLETED', completedAt: now } })
  await tx.jobStatusHistory.create({
    data: {
      jobId: job.id,
      fromStatus: status,
      toStatus: 'COMPLETED',
      reason: 'The last report on this visit was submitted.',
      changedById: context.userId,
    },
  })
  await log({
    entity: 'Job',
    entityId: job.id,
    action: 'UPDATE',
    before: { status: job.status },
    after: { status: 'COMPLETED', via: 'report submission' },
  })
}

/**
 * Validates and writes one report inside the caller's transaction.
 *
 * `log` is the audit logger from `withAudit`; every business row this creates gets an entry, not just
 * the Report (CLAUDE.md rule 6).
 */
export async function applyReport(
  context: AuthContext,
  tx: Tx,
  raw: unknown,
  log: AuditLogger,
): Promise<ReportSummary> {
  const envelope = parseInput(envelopeSchema, raw)
  const job = await reportJob(context, tx, envelope.jobId)

  if (!job.cranes.some((entry) => entry.craneId === envelope.craneId)) {
    throw new ValidationError({ craneId: ['That crane is not on this job.'] })
  }

  if (!job.jobType.defaultReportTemplateId) {
    throw new RuleError('This job type has no report template. Ask the office to attach one.')
  }

  const templateRow = await tx.reportTemplate.findUnique({
    where: { id: job.jobType.defaultReportTemplateId },
    select: { id: true, version: true, schema: true },
  })
  if (!templateRow) {
    throw new RuleError('This job type points at a report template that no longer exists.')
  }

  const template = templateSchema.safeParse(templateRow.schema)
  if (!template.success) {
    throw new RuleError('The report template is not valid. Ask the office to check it.')
  }

  const craneType = job.cranes.find((entry) => entry.craneId === envelope.craneId)!.crane.type
  const sheets = await checklistForJob(tx, job.jobType, [craneType])
  const checklistItems = sheets.byType.get(craneType) ?? sheets.fallback

  // A phone still holding a sheet the office has replaced would have these answers silently
  // stripped by the schema below, storing an empty checklist. Refuse and say what to do instead.
  const knownCodes = new Set(checklistItems.map((item) => item.code))
  const stale = submittedAnswerCodes(raw).find((code) => !knownCodes.has(code))
  if (stale) {
    throw new ValidationError({
      checklist: ['The checklist for this crane has changed. Sync and fill the report in again.'],
    })
  }

  const input = parseInput(reportSubmitSchema(template.data, checklistItems), raw)

  // Grading a Service Report is the point of it: every checklist line the technician answered must
  // carry a 1–4 rating, or the sheet says nothing the paper form did not. A line marked N/A is not
  // an answer to grade — the part is not on the crane. A job type that is not a Service Report may
  // not submit grades at all — it would be a second, unsanctioned rating scheme.
  if (job.jobType.isServiceReport) {
    const answered = Object.keys(input.checklist).filter((code) => {
      const answer = input.checklist[code]
      // N/A is an answer in itself: a part that is not fitted has no condition to grade.
      return (
        answer?.result !== 'N/A' &&
        Boolean(answer?.result || answer?.measurement !== null || answer?.note)
      )
    })
    const ungraded = answered.filter((code) => input.grades?.[code]?.grade == null)
    if (ungraded.length > 0) {
      throw new ValidationError({
        grades: [`Grade every component you recorded — ${ungraded.length} line(s) still ungraded.`],
      })
    }
  } else if (Object.keys(input.grades ?? {}).length > 0) {
    throw new ValidationError({
      grades: ['This job type is not a Service Report, so it does not carry condition grades.'],
    })
  }

  // The phone must be filling in the version it actually rendered. Silently accepting a newer
  // template would store answers the technician never saw.
  if (input.templateId !== templateRow.id || input.templateVersion !== templateRow.version) {
    throw new ValidationError({
      templateVersion: ['The report template has changed. Sync and fill the report in again.'],
    })
  }

  if (await tx.report.findUnique({ where: { id: input.reportId }, select: { id: true } })) {
    throw new RuleError('This report has already been submitted.')
  }

  const files = await tx.file.findMany({
    where: {
      id: {
        in: [
          ...input.photoFileIds,
          input.technicianSignatureFileId,
          ...(input.customerSignatureFileId ? [input.customerSignatureFileId] : []),
        ],
      },
      jobId: input.jobId,
      uploadedById: context.userId,
      deletedAt: null,
    },
    select: { id: true, kind: true },
  })
  const fileById = new Map(files.map((file) => [file.id, file.kind]))

  const missingPhoto = input.photoFileIds.find((id) => fileById.get(id) !== 'PHOTO')
  if (missingPhoto) {
    throw new ValidationError({ photos: ['A photo did not upload. Take it again.'] })
  }
  if (fileById.get(input.technicianSignatureFileId) !== 'SIGNATURE') {
    throw new ValidationError({ technicianSignature: ['The technician signature did not upload.'] })
  }
  if (
    input.customerSignatureFileId &&
    fileById.get(input.customerSignatureFileId) !== 'SIGNATURE'
  ) {
    throw new ValidationError({ customerSignature: ['The customer signature did not upload.'] })
  }

  const parts =
    input.parts.length > 0
      ? await tx.part.findMany({
          where: {
            partNumber: { in: input.parts.map((part) => part.partNumber) },
            deletedAt: null,
            isActive: true,
          },
          select: { id: true, partNumber: true, cost: true, trackSerialOrBatch: true },
        })
      : []
  const partByNumber = new Map(parts.map((part) => [part.partNumber, part]))
  for (const used of input.parts) {
    const part = partByNumber.get(used.partNumber)
    if (!part) {
      throw new ValidationError({ parts: [`${used.partNumber} is not in the parts catalogue.`] })
    }
    // A traced part with no serial is a movement that cannot follow the rope to a crane, which is
    // the whole point of tracing it (slice 24). The report stays on the phone until it is typed.
    if (part.trackSerialOrBatch && !used.serialOrBatch) {
      throw new ValidationError({
        parts: [`Record the serial or batch for ${used.partNumber} — it is a traced part.`],
      })
    }
  }

  // Field data wins for the technician's own report. A different report already sitting on this
  // job and crane is recorded rather than overwritten (brief §10, CLAUDE.md rule 11).
  const other = await tx.report.findFirst({
    where: { jobId: input.jobId, craneId: input.craneId, id: { not: input.reportId } },
    orderBy: { createdAt: 'desc' },
    select: { id: true, status: true },
  })
  if (other) {
    await tx.conflictLog.create({
      data: {
        entity: 'Report',
        entityId: input.reportId,
        resolution: 'FIELD_WINS',
        detail: {
          jobId: input.jobId,
          craneId: input.craneId,
          otherReportId: other.id,
          otherStatus: other.status,
        },
        userId: context.userId,
      },
    })
  }

  const submittedAt = new Date()
  const data: Record<string, unknown> = {
    ...(input.data as Record<string, unknown>),
    checklist: input.checklist,
    // The grades carry the checklist line's wording as it stood when the technician signed, for the
    // same reason the template version is stored: an issued report must re-render as issued.
    ...(job.jobType.isServiceReport
      ? {
          grades: Object.fromEntries(
            Object.entries(input.grades ?? {}).map(([code, entry]) => [
              code,
              {
                grade: entry.grade,
                comment: entry.comment,
                label: checklistItems.find((item) => item.code === code)?.label ?? null,
              },
            ]),
          ),
        }
      : {}),
    // Snapshotted like every other answer: the issued PDF embeds these exact photographs, so adding
    // or removing a File row later cannot change what a signed report says was attached.
    photoFileIds: input.photoFileIds,
  }

  const report = await tx.report.create({
    data: {
      id: input.reportId,
      jobId: input.jobId,
      craneId: input.craneId,
      templateId: templateRow.id,
      templateVersion: templateRow.version,
      data: data as Prisma.InputJsonValue,
      status: 'SUBMITTED',
      submittedAt,
      technicianSignedById: context.userId,
      technicianSignerName: input.technicianSignerName,
      technicianSignedAt: submittedAt,
      technicianSignatureFileId: input.technicianSignatureFileId,
      customerSignerName: input.customerSignerName,
      customerSignerDesignation: input.customerSignerDesignation,
      customerSignedAt: input.customerSignatureFileId ? submittedAt : null,
      customerSignatureFileId: input.customerSignatureFileId,
      customerDeclinedReason: input.customerDeclinedReason,
      safeToOperate: safeToOperateCode(data.safeToOperate),
      createdById: context.userId,
    },
  })

  await log({
    entity: 'Report',
    entityId: report.id,
    action: 'CREATE',
    after: {
      jobId: report.jobId,
      craneId: report.craneId,
      templateId: report.templateId,
      templateVersion: report.templateVersion,
      status: report.status,
      safeToOperate: report.safeToOperate,
      documentNumber: report.documentNumber,
    },
  })

  // Findings live as rows so slice 9 can turn one into a follow-up job. The same answers stay in
  // `data.findings` because the issued report has to re-render exactly as signed.
  const findingRows = Array.isArray(data.findings) ? (data.findings as Array<Record<string, unknown>>) : []
  for (const row of findingRows) {
    const severity = SEVERITIES[row.severity as keyof typeof SEVERITIES]
    if (!severity) continue
    const finding = await tx.finding.create({
      data: {
        reportId: report.id,
        craneId: input.craneId,
        component: String(row.component ?? ''),
        description: String(row.description ?? ''),
        severity,
        recommendation: row.recommendation ? String(row.recommendation) : null,
      },
    })
    await log({ entity: 'Finding', entityId: finding.id, action: 'CREATE', after: finding })
  }

  // Parts issued on a job are StockMovements — never a JSON list that stock could drift from
  // (CLAUDE.md rule 10). Since slice 22 they go through `postMovement`, which is the only writer of
  // the ledger and the on-hand level, so issuing from the field now decrements the shelf too.
  for (const used of input.parts) {
    const part = partByNumber.get(used.partNumber)!
    await issuePartForReport(tx, log, context, {
      partId: part.id,
      quantity: used.quantity,
      unitCost: Number(part.cost),
      serialOrBatch: used.serialOrBatch,
      jobId: input.jobId,
      reportId: report.id,
    })
  }

  // The technician's side of "the work is done": when this was the last crane's report, the job
  // moves to Completed without waiting for the office to make two clicks. Guarded inside, and a
  // no-op when a crane is still outstanding or the job is not dispatched/in progress.
  await completeJobIfLastReport(context, tx, log, job)

  return { reportId: report.id, status: 'SUBMITTED', submittedAt: submittedAt.toISOString() }
}

/** Standalone submission — the path a future online form uses, and the one integration tests call. */
export async function submitReport(
  context: AuthContext,
  raw: unknown,
  client?: Tx,
): Promise<ReportSummary> {
  assertCan(context, 'report.submit')
  return withAudit(context, (tx, log) => applyReport(context, tx, raw, log), client)
}

/**
 * Reports on one job. Both read capabilities are accepted; the row filter decides which reports the
 * caller may see, so an office role and a technician share the function without sharing the data.
 */
export async function reportsForJob(context: AuthContext, jobId: string) {
  if (!can(context.role, 'report.read.all') && !can(context.role, 'report.read.own')) {
    throw new ForbiddenError()
  }
  return db.report.findMany({
    where: { jobId, ...reportReadWhere(context) },
    orderBy: { createdAt: 'desc' },
    select: {
      id: true,
      craneId: true,
      status: true,
      submittedAt: true,
      approvedAt: true,
      documentNumber: true,
      safeToOperate: true,
      crane: { select: { assetTag: true } },
    },
  }).then((rows) => rows.map((row) => ({ ...row, craneTag: row.crane.assetTag })))
}
