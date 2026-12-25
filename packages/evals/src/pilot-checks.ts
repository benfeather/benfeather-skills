import { checkOnce, type Checking } from './check-run.ts'
import { inSequence } from './in-sequence.ts'
import type { Fixture } from './load-fixture.ts'
import type { StoredRun } from './read-runs.ts'

/** How often one check passed. */
export interface CheckRate {
  readonly name: string
  readonly passed: number
  readonly runs: number
}

/** Why a task's checks can't show a difference: every run passes them all, or none passes any. */
export type CheckFlag = 'all-pass' | 'none-pass'

/** What the fixture's checks found over a pilot's runs. */
export interface PilotChecks {
  /** In the fixture's order. */
  readonly checks: readonly CheckRate[]
  /** Null when the checks can show a difference, or the fixture has none. */
  readonly flag: CheckFlag | null
}

/**
 * Counts how often each of a fixture's checks passed, running them only on a run that has no
 * recorded results.
 *
 * @param fixture - The fixture.
 * @param runs - The pilot's runs.
 * @param checking - The fixture's registration and the context.
 * @returns Each check's count, and whether they can show a difference.
 * @throws EvalsError when a run's checks haven't run and can't.
 */
export async function pilotChecks(
  fixture: Fixture,
  runs: readonly StoredRun[],
  checking: Checking,
): Promise<PilotChecks> {
  const results = (await inSequence(runs, (run) => checkOnce(fixture, run, checking))).flat()
  const checks = fixture.checks.map(({ name }) => ({
    name,
    passed: results.filter((result) => result.name === name && result.passed).length,
    runs: runs.length,
  }))
  if (checks.length === 0) return { checks, flag: null }
  if (checks.every(({ passed }) => passed === runs.length)) return { checks, flag: 'all-pass' }
  return { checks, flag: checks.every(({ passed }) => passed === 0) ? 'none-pass' : null }
}
