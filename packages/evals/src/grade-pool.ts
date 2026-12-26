import { EvalsError } from './evals-error.ts'
import type { GradingContext } from './grade-cohort.ts'
import { gradeFixture } from './grade-fixture.ts'
import { inSequence } from './in-sequence.ts'
import { alphaOf, type KeepRule } from './keep-rule.ts'
import type { Fixture } from './load-fixture.ts'
import { type Pool, poolScorecards } from './pool.ts'
import { writePool } from './write-scorecard.ts'

/** A graded pool, and the same as Markdown for a reader. */
export interface GradedPool {
  readonly pool: Pool
  readonly report: string
}

/** Where a pool's runs are and how they are graded. */
export interface PoolGrading {
  /** Where run folders go, one subfolder per fixture. */
  readonly runsDir: string
  readonly context: GradingContext
}

/**
 * Finds the one keep rule fixtures share. What settles a tie pair may differ, since no pool does.
 *
 * @param fixtures - The fixtures.
 * @returns The rule, less any tie pair.
 * @throws EvalsError `bad-fixture` when there are none, two share a name, or two differ in
 *   baseline, margin or alpha.
 */
function sharedRule(fixtures: readonly Fixture[]): KeepRule {
  const names = fixtures.map(({ name }) => name)
  const twice = names.find((name, index) => names.indexOf(name) !== index)
  if (twice !== undefined) throw new EvalsError('bad-fixture', `${twice} is in the pool twice`)
  const rules = fixtures.map(({ keep }) => ({
    baseline: keep.baseline,
    margin: keep.margin,
    alpha: alphaOf(keep),
  }))
  const [rule] = rules
  if (rule === undefined) throw new EvalsError('bad-fixture', 'a pool needs at least one fixture')
  const other = rules.findIndex((each) => JSON.stringify(each) !== JSON.stringify(rule))
  if (other !== -1) {
    throw new EvalsError(
      'bad-fixture',
      `a pool needs one keep rule, and ${names[0]} and ${names[other]} differ in baseline, margin or alpha`,
    )
  }
  return rule
}

/**
 * Grades one condition against the baseline over several fixtures: each fixture as
 * `gradeFixture` grades that pair, into its own scorecard, then all of them into one verdict,
 * written beside their folders.
 *
 * @param fixtures - The fixtures as they stand.
 * @param pair - The condition and the fixtures' baseline, in either order.
 * @param grading - Where the runs are, and the context.
 * @returns The pool and its Markdown report.
 * @throws EvalsError `bad-fixture` when the fixtures can't be pooled, `bad-condition` when the
 *   pair isn't the baseline and another condition, both before anything is graded, and as
 *   `gradeFixture` does.
 */
export async function gradePool(
  fixtures: readonly Fixture[],
  pair: readonly string[],
  grading: PoolGrading,
): Promise<GradedPool> {
  const { runsDir, context } = grading
  const rule = sharedRule(fixtures)
  const [condition, ...rest] = pair.filter((name) => name !== rule.baseline)
  if (condition === undefined || rest.length > 0 || pair.length !== 2) {
    throw new EvalsError(
      'bad-condition',
      `a pool's pair is one condition and the baseline, ${rule.baseline}, not ${pair.join()}`,
    )
  }
  const graded = await inSequence(fixtures, (fixture) =>
    gradeFixture(fixture, runsDir, context, [condition, rule.baseline]),
  )
  const pool = poolScorecards(
    graded.map(({ scorecard }) => scorecard),
    condition,
    rule,
  )
  return { pool, report: await writePool(runsDir, pool) }
}
