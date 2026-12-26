import { checkOnce, type Checking } from './check-run.ts'
import { type ConditionCount, totalOf } from './compare-counts.ts'
import { inSequence } from './in-sequence.ts'
import type { Fixture } from './load-fixture.ts'
import type { StoredRun } from './read-runs.ts'

/** How often one check passed. */
export interface CheckRate {
  readonly name: string
  readonly passed: number
  readonly runs: number
}

/** How many of a pilot's runs did what one behaviour count looks for. */
export interface CountRate extends Omit<ConditionCount, 'condition'> {
  readonly name: string
}

/** What the fixture's checks and behaviour counts found over a pilot's runs. */
export interface PilotChecks {
  /** In the fixture's order. */
  readonly checks: readonly CheckRate[]
  /** In the fixture's order; empty when it declares none. */
  readonly counts: readonly CountRate[]
  /**
   * Whether the task is unable to show a difference by either: every run passes every check, and no
   * count varies between the runs that tell. A fixture without checks is flagged only when no grader
   * judges its runs either.
   */
  readonly flagged: boolean
}

/** What reading a pilot's checks needs, and whether a grader judges its runs too. */
export interface PilotChecking extends Checking {
  readonly judged: boolean
}

/**
 * Counts how often each of a fixture's checks passed and each of its counted behaviours happened,
 * running them only on a run that has no recorded results.
 *
 * @param fixture - The fixture.
 * @param runs - The pilot's runs, all of one condition.
 * @param checking - The fixture's registration, the context and whether the runs are judged.
 * @returns The totals, and whether they leave the task unable to show a difference.
 * @throws EvalsError when a run's checks haven't run and can't.
 */
export async function pilotChecks(
  fixture: Fixture,
  runs: readonly [StoredRun, ...StoredRun[]],
  checking: PilotChecking,
): Promise<PilotChecks> {
  const passes = await inSequence(runs, (run) => checkOnce(fixture, run, checking))
  const results = passes.flatMap((pass) => pass.results)
  const checks = fixture.checks.map(({ name }) => ({
    name,
    passed: results.filter((result) => result.name === name && result.passed).length,
    runs: runs.length,
  }))
  const { condition } = runs[0].record
  const outcomes = passes.map(({ counts }) => ({ condition, counts }))
  const counts = fixture.counts.map(({ name }) => {
    const { happened, runs: told, unknown } = totalOf(condition, name, outcomes)
    return { name, happened, runs: told, unknown }
  })
  const tells = checks.length > 0 || !checking.judged
  const allPass = checks.every(({ passed }) => passed === runs.length)
  const varies = counts.some(({ happened, runs: told }) => happened > 0 && happened < told)
  return { checks, counts, flagged: tells && allPass && !varies }
}
