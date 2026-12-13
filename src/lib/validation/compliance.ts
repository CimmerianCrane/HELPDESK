/**
 * Whether a compliance rule is in force (brief §7).
 *
 * A rule's interval, its "an AE is required" and its citation are rows in `ComplianceRule`, never
 * code. This file holds the one pure question asked of them, so the schedule picker, the adoption
 * check and their tests all ask it the same way.
 */

/**
 * Is this rule the one in force? `effectiveTo` is inclusive of the day it names: a rule that ends on
 * 12/09/2025 still applied to a service done that morning.
 */
export function isRuleInForce(
  rule: { isActive: boolean; effectiveFrom: Date | null; effectiveTo: Date | null },
  now: Date = new Date(),
): boolean {
  if (!rule.isActive) return false
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
  if (rule.effectiveFrom && rule.effectiveFrom.getTime() > today) return false
  if (rule.effectiveTo && rule.effectiveTo.getTime() < today) return false
  return true
}
