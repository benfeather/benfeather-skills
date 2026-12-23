import { EvalsError } from './evals-error.ts'
import type { KeepRule } from './keep-rule.ts'
import type { Fixture } from './load-fixture.ts'
import type { StoredRun } from './read-runs.ts'

/** Two conditions to grade alone, by name. */
export type Pair = readonly [string, string]

/** What a pair's grading covers: its runs, and the fixture with the rule that settles them. */
export interface PairGrading {
  readonly fixture: Fixture
  readonly runs: readonly StoredRun[]
}

/**
 * The rule that settles two conditions graded alone: the fixture's own when one is its baseline,
 * else the same rule with the two as its tie pair.
 *
 * @param rule - The fixture's rule.
 * @param pair - The two conditions.
 * @returns The rule for grading them.
 */
function ruleForPair(rule: KeepRule, pair: Pair): KeepRule {
  return pair.includes(rule.baseline) ? rule : { ...rule, tie: pair }
}

/**
 * Narrows a fixture's grading to two conditions. The fixture it returns is for the verdicts
 * alone: a run's registration digests the rule as the fixture states it, not this one.
 *
 * @param fixture - The fixture as it stands.
 * @param runs - Every run of it.
 * @param pair - The two conditions.
 * @returns Their runs, and the fixture with the rule that settles them.
 * @throws EvalsError `no-runs` naming a condition that has none.
 */
export function narrowToPair(
  fixture: Fixture,
  runs: readonly StoredRun[],
  pair: Pair,
): PairGrading {
  const missing = pair.find((name) => runs.every(({ record }) => record.condition !== name))
  if (missing !== undefined) throw new EvalsError('no-runs', `${missing} has no runs`)
  return {
    fixture: { ...fixture, keep: ruleForPair(fixture.keep, pair) },
    runs: runs.filter(({ record }) => pair.includes(record.condition)),
  }
}
