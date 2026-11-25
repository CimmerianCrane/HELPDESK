import { z } from 'zod'

/**
 * Input rules for a customer's contracts (brief §5, §8; Phase 4, slice 29).
 *
 * A contract records the customer's terms of trade: its type, its term, what it covers and when it
 * renews. It is a renewal reminder and a link on the job, not a second pricing engine.
 */

export const CONTRACT_TYPES = ['AMC', 'ADHOC', 'WARRANTY', 'RENTAL'] as const

export const CONTRACT_TYPE_LABELS: Record<(typeof CONTRACT_TYPES)[number], string> = {
  AMC: 'Annual maintenance contract',
  ADHOC: 'Ad hoc arrangement',
  WARRANTY: 'Warranty / callback',
  RENTAL: 'Equipment rental',
}

export type ContractTypeValue = (typeof CONTRACT_TYPES)[number]

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Use ${max} characters or fewer.`)
    .optional()
    .transform((value) => (value ? value : null))

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/

/** A date input, read as UTC midnight — the convention every other date form uses. */
function isoDayToUtc(value: string): Date | null {
  const date = new Date(`${value}T00:00:00Z`)
  if (Number.isNaN(date.getTime())) return null
  return date.toISOString().slice(0, 10) === value ? date : null
}

const optionalDay = z
  .union([z.literal(''), z.string().regex(ISO_DAY, 'Use a date like 2026-10-26.')])
  .optional()
  .transform((value) => (value === '' || value === undefined ? null : value))
  .superRefine((value, ctx) => {
    if (value !== null && isoDayToUtc(value) === null) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'That is not a real date.' })
    }
  })
  .transform((value) => (value === null ? null : isoDayToUtc(value)))

const includedVisits = z
  .union([
    z.literal(''),
    z.undefined(),
    z.coerce.number().int('Use whole visits.').min(0).max(1000, 'Use 1000 visits or fewer.'),
  ])
  .optional()
  .transform((value) => (value === '' || value === undefined ? null : value))

/** Repeating checkboxes arrive as a bare string when only one is ticked. */
const coveredCraneIds = z
  .union([z.string(), z.array(z.string())])
  .optional()
  .transform((value) => {
    if (value === undefined) return []
    const list = Array.isArray(value) ? value : [value]
    return [...new Set(list.map((id) => id.trim()).filter(Boolean))]
  })

const contractFields = {
  type: z.enum(CONTRACT_TYPES, {
    errorMap: () => ({ message: 'Choose the kind of contract.' }),
  }),
  reference: optionalText(80),
  startDate: optionalDay,
  endDate: optionalDay,
  renewalDate: optionalDay,
  includedVisits,
  scopeNotes: optionalText(4000),
  coveredCraneIds,
}

export type ContractInput = z.infer<z.ZodObject<typeof contractFields>>

function checkDates(
  input: { startDate: Date | null; endDate: Date | null; renewalDate: Date | null },
  ctx: z.RefinementCtx,
) {
  if (input.startDate && input.endDate && input.endDate < input.startDate) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['endDate'],
      message: 'A contract cannot end before it starts.',
    })
  }
  if (input.startDate && input.renewalDate && input.renewalDate < input.startDate) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['renewalDate'],
      message: 'The renewal date cannot come before the start date.',
    })
  }
}

export const createContractSchema = z.object(contractFields).superRefine(checkDates)

export const updateContractSchema = createContractSchema

/** A renewal counts as "coming up" inside this window, the way certificates do at 90 days. */
export const RENEWAL_WINDOW_DAYS = 90

export type RenewalState = 'none' | 'due' | 'overdue'

/** Derived from the clock, never stored — a renewal date is a fact and this is an opinion of it. */
export function renewalState(
  renewalDate: Date | null,
  now: Date = new Date(),
): RenewalState {
  if (!renewalDate) return 'none'
  const days = Math.round(
    (Date.UTC(renewalDate.getUTCFullYear(), renewalDate.getUTCMonth(), renewalDate.getUTCDate()) -
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())) /
      86_400_000,
  )
  if (days < 0) return 'overdue'
  return days <= RENEWAL_WINDOW_DAYS ? 'due' : 'none'
}

/**
 * Does this contract cover this job's cranes? A contract that names no cranes covers the whole
 * customer — the usual AMC — and one that names cranes covers only those.
 */
export function contractCoversCranes(
  coveredCraneIds: readonly string[],
  jobCraneIds: readonly string[],
): boolean {
  if (coveredCraneIds.length === 0) return true
  return jobCraneIds.some((id) => coveredCraneIds.includes(id))
}
