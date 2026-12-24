import { createHash } from 'node:crypto'

import { EvalsError } from './evals-error.ts'
import type { Fixture } from './load-fixture.ts'
import type { StoredRun } from './read-runs.ts'

/**
 * Fingerprints what a fixture fixes before its first run: rubric, keep rule, checks, the files
 * in its checks folder and whether its grader sees the runs, so none can be tuned to the results.
 * The last counts only when it is on, so a fixture without it keeps the digest it had.
 *
 * @param fixture - The fixture.
 * @returns A SHA-256 hex digest.
 */
export function registrationOf(fixture: Fixture): string {
  const { rubric, keep, checks, checkFiles, graderSeesRun } = fixture
  const fixed = { rubric, keep, checks, checkFiles, ...(graderSeesRun ? { graderSeesRun } : {}) }
  return createHash('sha256').update(JSON.stringify(fixed)).digest('hex')
}

/** A run as pre-registration sees it. */
export type RegisteredRun = Pick<StoredRun, 'dir' | 'record' | 'checks'>

/**
 * Finds the registration a run stands under: that of the checks last run on it, else its own.
 *
 * @param run - The run.
 * @returns The digest, or undefined for a run recorded before registration existed.
 */
export function standingRegistration(run: RegisteredRun): string | undefined {
  return run.checks.at(-1)?.registration ?? run.record.registration
}

/**
 * Refuses to grade runs made under a different rubric, keep rule, checks or check scripts than
 * the fixture's now, or with its grader seeing the runs or not where it now does the other. A
 * run amended to the fixture's checks counts as made under them.
 *
 * @param fixture - The fixture as it stands.
 * @param runs - Its runs.
 * @throws EvalsError `not-registered` naming the first run whose registration differs.
 */
export function assertRegistered(fixture: Fixture, runs: readonly RegisteredRun[]): void {
  const current = registrationOf(fixture)
  const stale = runs.find((run) => standingRegistration(run) !== current)
  if (stale !== undefined) {
    throw new EvalsError(
      'not-registered',
      `${fixture.name}'s rubric, keep rule, checks, check scripts or graderSeesRun changed after ${stale.dir} ran; ` +
        'restore them, or start a new fixture. If only a check that misread the outcome was fixed, `recheck` amends the runs',
    )
  }
}
