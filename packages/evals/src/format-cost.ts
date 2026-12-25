import type { ConditionSummary } from './scorecard.ts'

/**
 * Formats a cost to the cent.
 *
 * @param usd - The cost in dollars.
 * @returns The text, such as `$0.23`.
 */
export function dollars(usd: number): string {
  return `$${usd.toFixed(2)}`
}

/**
 * Sets what one condition's runs cost against another's, to end the verdict between them.
 *
 * @param conditions - The cohort's summaries.
 * @param pair - The two conditions, the one the verdict is about first.
 * @returns The text, or nothing when either's cost is unknown.
 */
export function costAgainst(
  conditions: readonly ConditionSummary[],
  pair: readonly [string, string],
): string {
  const costs = pair.flatMap((name) =>
    conditions.flatMap(({ condition, medianCostUsd }) =>
      condition === name && medianCostUsd !== null ? [dollars(medianCostUsd)] : [],
    ),
  )
  return costs.length === pair.length ? `, at ${costs.join(' a run against ')}` : ''
}
