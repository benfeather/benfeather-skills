import { mean } from './averages.ts'
import type { Cohort, Scorecard } from './cohort.ts'
import { alphaOf, type KeepRule, reaches } from './keep-rule.ts'
import { type Contest, lowestP, pooledP } from './permutation-test.ts'
import { type PooledCount, poolCounts } from './pool-counts.ts'
import { type KeepVerdict, readableEnough } from './scorecard.ts'

/** A value of the condition's, then the same of its baseline. */
export type Both<T> = readonly [condition: T, baseline: T]

/** What one fixture brings to a pool. */
export interface PooledFixture {
  readonly fixture: string
  readonly runs: Both<number>
  /** The share of the pairs between the two that the condition won, or null when none could be read. */
  readonly score: number | null
  readonly checkPassRates: Both<number | null>
  /** The fixture's own verdict, as its scorecard gives it. */
  readonly verdict: KeepVerdict
}

/** One harness, model and effort's runs over every fixture. */
export interface PooledCohort extends Pick<Cohort, 'harness' | 'model' | 'effort' | 'grader'> {
  /** The fixtures with runs of both conditions, in the order they were named. */
  readonly fixtures: readonly PooledFixture[]
  /** The mean of the fixtures' scores, or null when one has none. */
  readonly score: number | null
  /** The mean of the fixtures' check pass rates, less fixtures without checks. */
  readonly checkPassRates: Both<number | null>
  /** The keep rule applied to the pool. */
  readonly verdict: KeepVerdict
  /** The fixtures that carry the verdict: without any one of them, the rest give the other. */
  readonly carriedBy: readonly string[]
  /** The fixtures whose grader stopped. */
  readonly stopped: readonly string[]
  /** The fixtures' behaviour counts, a name's together; absent when they declare none. */
  readonly counts?: readonly PooledCount[]
}

/** One verdict for a condition over several fixtures. */
export interface Pool {
  readonly fixtures: readonly string[]
  readonly condition: string
  readonly keep: KeepRule
  /** The fixtures some of whose checks were amended or replayed after they were first recorded. */
  readonly rechecked: readonly string[]
  readonly cohorts: readonly PooledCohort[]
}

/** A fixture whose score could be read. */
type Scored = PooledFixture & { readonly score: number }

/** A fixture's name with its cohort of one harness, model and effort, if it has one. */
interface FixtureCohort {
  readonly fixture: string
  readonly cohort: Cohort | undefined
}

/** What a cohort gives a pool, or why it can't. */
type Part =
  | { readonly found: PooledFixture; readonly unreadable: string | null }
  | { readonly found: null; readonly unreadable: string }

/**
 * Reads what a fixture's cohort brings to a pool.
 *
 * @param from - The fixture and its cohort.
 * @param condition - The condition pooled.
 * @param baseline - Its baseline.
 * @returns Its part, with why its judgements can't be used, if they can't.
 */
function partOf(from: FixtureCohort, condition: string, baseline: string): Part {
  const { fixture, cohort } = from
  const [mine, base] = [condition, baseline].map((name) =>
    cohort?.conditions.find((each) => each.condition === name),
  )
  const verdict = cohort?.verdicts.find((each) => each.condition === condition)
  if (mine === undefined || base === undefined || verdict === undefined) {
    const missing = [...(mine ? [] : [condition]), ...(base ? [] : [baseline])]
    return { found: null, unreadable: `${fixture} has no runs of ${missing.join(' and ')}` }
  }
  const score = mine.winShares[baseline] ?? null
  const found = {
    fixture,
    runs: [mine.runs, base.runs] as const,
    score,
    checkPassRates: [mine.checkPassRate, base.checkPassRate] as const,
    verdict,
  }
  const read = score !== null && readableEnough(mine) && readableEnough(base)
  return {
    found,
    unreadable: read || verdict.keep !== null ? null : `${fixture}: ${verdict.withheld}`,
  }
}

/**
 * The pooled margin: the condition's mean score over the fixtures less the baseline's.
 *
 * @param fixtures - The fixtures.
 * @returns The margin.
 */
function marginOf(fixtures: readonly Scored[]): number {
  return 2 * mean(fixtures.map(({ score }) => score)) - 1
}

/**
 * The pooled p-value, from relabelling the runs within each fixture.
 *
 * @param fixtures - The fixtures.
 * @returns The p-value.
 */
function pOf(fixtures: readonly Scored[]): number {
  return pooledP(
    fixtures.map(({ score, runs }): Contest => ({ wins: score * (runs[0] * runs[1]), runs })),
  )
}

/**
 * Tells whether a pool meets the keep rule but for chance: the mean check pass rate is no worse
 * than the baseline's, and the margin is reached.
 *
 * @param fixtures - The fixtures.
 * @param rule - The keep rule.
 * @returns True when it does.
 */
function leads(fixtures: readonly Scored[], rule: KeepRule): boolean {
  const checksAhead = mean(
    fixtures.map(({ checkPassRates: [mine, base] }) => (mine ?? 0) - (base ?? 0)),
  )
  return reaches(checksAhead, 0) && reaches(marginOf(fixtures), rule.margin)
}

/**
 * Finds the fixtures that carry a verdict. A kept condition's is one without which the rest no
 * longer lead by the rule's margin and checks: their higher p-value alone doesn't count, since
 * fewer runs raise it whatever they say. A cut condition's is one without which the rest would
 * be kept.
 *
 * @param fixtures - The pool's fixtures.
 * @param rule - The keep rule.
 * @param keep - The pool's verdict.
 * @returns Their names; none for a pool of one.
 */
function carriersOf(fixtures: readonly Scored[], rule: KeepRule, keep: boolean): string[] {
  if (fixtures.length === 1) return []
  return fixtures
    .filter((each) => {
      const rest = fixtures.filter((other) => other !== each)
      return keep ? !leads(rest, rule) : leads(rest, rule) && pOf(rest) <= alphaOf(rule)
    })
    .map(({ fixture }) => fixture)
}

/**
 * Says why a pool's runs are too few to reach alpha, if they are.
 *
 * @param fixtures - The pool's fixtures.
 * @param pair - The condition and its baseline.
 * @param alpha - The highest p-value that counts as more than chance.
 * @returns The reason, or null.
 */
function tooFewRuns(
  fixtures: readonly PooledFixture[],
  pair: Both<string>,
  alpha: number,
): string | null {
  const lowest = fixtures.reduce((product, { runs }) => product * lowestP(runs), 1)
  if (lowest <= alpha) return null
  const counts = fixtures.map(
    ({ fixture, runs }) => `${fixture}: ${pair[0]} ${runs[0]}, ${pair[1]} ${runs[1]}`,
  )
  const reach = `p can reach ${lowest.toFixed(3)} at best, and must be at most ${alpha}`
  return `too few runs (${counts.join('; ')}): ${reach}`
}

/**
 * Applies the keep rule to a pool.
 *
 * @param parts - Each fixture's part.
 * @param condition - The condition pooled.
 * @param rule - The keep rule.
 * @returns The verdict and the fixtures that carry it.
 */
function settle(
  parts: readonly Part[],
  condition: string,
  rule: KeepRule,
): Pick<PooledCohort, 'verdict' | 'carriedBy'> {
  const { baseline } = rule
  const fixtures = parts.flatMap(({ found }) => (found === null ? [] : [found]))
  const unreadable = parts.flatMap((part) => part.unreadable ?? [])
  const withheld =
    unreadable.length > 0
      ? unreadable.join('; ')
      : tooFewRuns(fixtures, [condition, baseline], alphaOf(rule))
  if (withheld !== null) {
    const verdict = { condition, baseline, margin: null, p: null, keep: null, withheld }
    return { verdict, carriedBy: [] }
  }
  const scored = fixtures.filter((each): each is Scored => each.score !== null)
  const p = pOf(scored)
  const keep = leads(scored, rule) && p <= alphaOf(rule)
  return {
    verdict: { condition, baseline, margin: marginOf(scored), p, keep },
    carriedBy: carriersOf(scored, rule, keep),
  }
}

/**
 * The mean of what is known.
 *
 * @param values - The values.
 * @returns The mean of those that aren't null, or null when all are.
 */
function meanKnown(values: readonly (number | null)[]): number | null {
  const known = values.filter((value) => value !== null)
  return known.length === 0 ? null : mean(known)
}

/**
 * Pools one harness, model and effort's cohorts.
 *
 * @param kind - One of the cohorts, for what they share.
 * @param from - Each fixture's cohort.
 * @param by - The condition pooled and the keep rule.
 * @returns The pooled cohort.
 */
function poolCohorts(
  kind: Cohort,
  from: readonly FixtureCohort[],
  by: { readonly condition: string; readonly rule: KeepRule },
): PooledCohort {
  const { harness, model, effort, grader } = kind
  const { condition, rule } = by
  const parts = from.map((each) => partOf(each, condition, rule.baseline))
  const fixtures = parts.flatMap(({ found }) => (found === null ? [] : [found]))
  const scores = fixtures.map(({ score }) => score)
  const counts = poolCounts(
    from.map(({ fixture, cohort }) => ({ fixture, counts: cohort?.counts ?? [] })),
  )
  return {
    harness,
    model,
    effort,
    grader,
    fixtures,
    score: scores.includes(null) ? null : meanKnown(scores),
    checkPassRates: [
      meanKnown(fixtures.map(({ checkPassRates }) => checkPassRates[0])),
      meanKnown(fixtures.map(({ checkPassRates }) => checkPassRates[1])),
    ],
    ...settle(parts, condition, rule),
    stopped: from.flatMap(({ fixture, cohort }) =>
      cohort === undefined || cohort.stopped === null ? [] : [fixture],
    ),
    ...(counts.length === 0 ? {} : { counts }),
  }
}

/**
 * What runs must share to be graded against each other, as one text.
 *
 * @param cohort - A cohort.
 * @returns Its harness, model and effort.
 */
function keyOf(cohort: Cohort): string {
  const { harness, model, effort } = cohort
  return JSON.stringify([harness, model, effort])
}

/**
 * Pools fixtures' scorecards of one condition against the baseline into one verdict per harness,
 * model and effort. Each fixture counts the same in the score and the checks, however many runs
 * it has. No verdict is given when a fixture lacks either condition's runs, when too few of its
 * judgements could be read, or when all the runs together are too few to reach alpha.
 *
 * @param scorecards - Each fixture's scorecard, holding both conditions; at least one.
 * @param condition - The condition.
 * @param rule - The keep rule the fixtures share.
 * @returns The pool.
 */
export function poolScorecards(
  scorecards: readonly Scorecard[],
  condition: string,
  rule: KeepRule,
): Pool {
  const kinds = new Map<string, Cohort>()
  for (const cohort of scorecards.flatMap(({ cohorts }) => cohorts)) {
    if (!kinds.has(keyOf(cohort))) kinds.set(keyOf(cohort), cohort)
  }
  return {
    fixtures: scorecards.map(({ fixture }) => fixture),
    condition,
    keep: rule,
    rechecked: scorecards.flatMap(({ fixture, rechecks }) =>
      rechecks.length === 0 ? [] : [fixture],
    ),
    cohorts: [...kinds].map(([key, kind]) =>
      poolCohorts(
        kind,
        scorecards.map(({ fixture, cohorts }) => ({
          fixture,
          cohort: cohorts.find((cohort) => keyOf(cohort) === key),
        })),
        { condition, rule },
      ),
    ),
  }
}
