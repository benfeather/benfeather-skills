import type { BehaviourCount, BetterCount, CountResult } from './behaviour-count.ts'
import { stratifiedFisherP } from './fisher-test.ts'

/** What was counted in one run. */
export interface CountedOutcome {
  readonly condition: string
  /** Each count's result; undefined when none was made. */
  readonly counts: readonly CountResult[] | undefined
}

/** How often a condition's runs did what a count looks for. */
export interface ConditionCount {
  readonly condition: string
  readonly happened: number
  /** The runs that tell. */
  readonly runs: number
  /** The runs left out, since their log can't tell. */
  readonly unknown: number
}

/** One behaviour counted in two conditions' runs. It settles nothing: no verdict reads it. */
export interface CountComparison {
  readonly name: string
  readonly better: BetterCount
  /** The two conditions; the keep rule's baseline, when it is one of them, comes second. */
  readonly pair: readonly [ConditionCount, ConditionCount]
  /** The condition whose share of runs is the better one, or null when the shares are level. */
  readonly ahead: string | null
  /** The two-sided p-value of Fisher's exact test. */
  readonly p: number
}

/**
 * Counts how many of a condition's runs did what a count looks for.
 *
 * @param condition - The condition.
 * @param name - The count's name.
 * @param outcomes - What was counted in each run of the cohort.
 * @returns The totals.
 */
export function totalOf(
  condition: string,
  name: string,
  outcomes: readonly CountedOutcome[],
): ConditionCount {
  const found = outcomes
    .filter((outcome) => outcome.condition === condition)
    .map(({ counts }) => counts?.find((count) => count.name === name)?.happened)
  const happened = found.filter((each) => each === true).length
  const runs = happened + found.filter((each) => each === false).length
  return { condition, happened, runs, unknown: found.length - runs }
}

/** Two conditions' totals of one count. */
export type CountPair = CountComparison['pair']

/** How far from level float rounding may leave shares that are. */
const LEVEL = 1e-9

/**
 * Adds up one condition's totals.
 *
 * @param totals - Its totals, at least one.
 * @returns Their sum.
 */
function sumOf(totals: readonly ConditionCount[]): ConditionCount {
  return totals.reduce((sum, each) => ({
    condition: sum.condition,
    happened: sum.happened + each.happened,
    runs: sum.runs + each.runs,
    unknown: sum.unknown + each.unknown,
  }))
}

/**
 * Compares two conditions on one count over strata, such as fixtures, each within itself.
 *
 * @param count - The count's name and which way is better.
 * @param strata - The conditions' totals in each, at least one, the conditions in one order.
 * @returns The comparison: totals added up, and who is ahead by how often the first condition did
 *   it over what each stratum's own share would have it do.
 */
export function compareStrata(
  count: Pick<BehaviourCount, 'name' | 'better'>,
  strata: readonly CountPair[],
): CountComparison {
  const { name, better } = count
  const pair = [sumOf(strata.map(([one]) => one)), sumOf(strata.map(([, other]) => other))] as const
  const lead = strata.reduce((sum, [one, other]) => {
    const excess = one.happened * other.runs - other.happened * one.runs
    return sum + excess / Math.max(1, one.runs + other.runs)
  }, 0)
  const leader = lead > 0 === (better === 'more') ? pair[0] : pair[1]
  return {
    name,
    better,
    pair,
    ahead: Math.abs(lead) < LEVEL ? null : leader.condition,
    p: stratifiedFisherP(
      strata.map(([one, other]) => [
        [one.happened, one.runs],
        [other.happened, other.runs],
      ]),
    ),
  }
}

/**
 * Compares every two conditions of a cohort on each count its fixture declares.
 *
 * @param counts - The fixture's counts.
 * @param outcomes - What was counted in each run of the cohort.
 * @param baseline - The keep rule's baseline.
 * @returns The comparisons, a pair's together, conditions in the order they first ran.
 */
export function compareCounts(
  counts: readonly BehaviourCount[],
  outcomes: readonly CountedOutcome[],
  baseline: string,
): CountComparison[] {
  const names = [...new Set(outcomes.map(({ condition }) => condition))].toSorted(
    (a, b) => Number(a === baseline) - Number(b === baseline),
  )
  return names.flatMap((one, index) =>
    names
      .slice(index + 1)
      .flatMap((other) =>
        counts.map((count) =>
          compareStrata(count, [
            [totalOf(one, count.name, outcomes), totalOf(other, count.name, outcomes)],
          ]),
        ),
      ),
  )
}
