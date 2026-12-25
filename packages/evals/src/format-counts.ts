import type { ConditionCount, CountComparison } from './compare-counts.ts'
import { pValue } from './p-value.ts'

/**
 * Formats how often a condition's runs did what a count looks for.
 *
 * @param count - The condition's totals.
 * @returns The text, such as `6 of 24`, with the runs left out as unknown, if any.
 */
export function occurrences(count: Omit<ConditionCount, 'condition'>): string {
  const { happened, runs, unknown } = count
  const text = `${happened} of ${runs}`
  return unknown === 0 ? text : `${text} (${unknown} unknown)`
}

/**
 * Formats one count of two conditions' runs.
 *
 * @param comparison - The comparison.
 * @returns A Markdown list item.
 */
export function countLine(comparison: CountComparison): string {
  const { name, better, pair, ahead, p } = comparison
  const [one, other] = pair
  const did = `${occurrences(one)} against ${occurrences(other)} (${pValue(p)})`
  const which = ahead === null ? 'the two are level' : `**${ahead}** did better`
  return `- ${name}, ${one.condition} against ${other.condition}: ${did}; ${better} is better: ${which}`
}

/**
 * Formats a cohort's behaviour counts.
 *
 * @param counts - The comparisons.
 * @returns A Markdown section.
 */
export function countSection(counts: readonly CountComparison[]): string {
  return [
    "### Behaviour counts\n\nRuns that did each, by condition. p: Fisher's exact test, two-sided. No score or verdict reads a count.\n",
    ...counts.map((each) => countLine(each)),
  ].join('\n')
}
