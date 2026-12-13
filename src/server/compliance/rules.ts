import type { CraneType, Prisma, ScheduleType } from '@prisma/client'
import { db, type Tx } from '@/lib/db'
import { isRuleInForce } from '@/lib/validation/compliance'
import { assertCan } from '@/server/auth/permissions'
import type { AuthContext } from '@/server/auth/types'

/**
 * Compliance rules, read-only (brief §7, slice 14). **Configuration, never code.**
 *
 * The rows are seeded configuration: there is no screen that writes them, so an interval, an "an AE
 * is required" and a citation are changed by the seed or by a maintainer, never invented in a form.
 * A crane's obligations are adopted from these rules when a schedule is created, and the citation is
 * copied onto the schedule so a question about a crane can be answered years later.
 */

export interface ComplianceRuleSummary {
  id: string
  craneType: CraneType
  scheduleType: ScheduleType
  intervalMonths: number | null
  requiresAE: boolean
  isActive: boolean
  effectiveFrom: Date | null
  effectiveTo: Date | null
  sourceReference: string
  reviewedAt: Date | null
  notes: string | null
}

const ruleSelect = {
  id: true,
  craneType: true,
  scheduleType: true,
  intervalMonths: true,
  requiresAE: true,
  isActive: true,
  effectiveFrom: true,
  effectiveTo: true,
  sourceReference: true,
  reviewedAt: true,
  notes: true,
} satisfies Prisma.ComplianceRuleSelect

type RuleRow = Prisma.ComplianceRuleGetPayload<{ select: typeof ruleSelect }>

function toSummary(row: RuleRow): ComplianceRuleSummary {
  return { ...row }
}

/**
 * The rules in force for one kind of crane, for the schedule form's "base this on a rule" select.
 * Only in-force rules are offered: adopting a superseded circular would be recording the wrong
 * obligation and there is nothing on screen that would say so.
 */
export async function rulesForCraneType(
  context: AuthContext,
  craneType: CraneType,
  client: Tx = db,
  now: Date = new Date(),
): Promise<ComplianceRuleSummary[]> {
  assertCan(context, 'schedule.manage')

  const rows = await client.complianceRule.findMany({
    where: { craneType, isActive: true },
    select: ruleSelect,
    orderBy: [{ scheduleType: 'asc' }, { effectiveFrom: 'desc' }],
  })
  return rows.filter((row) => isRuleInForce(row, now)).map(toSummary)
}
