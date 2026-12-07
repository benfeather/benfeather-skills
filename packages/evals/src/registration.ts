import { createHash } from 'node:crypto'

import { EvalsError } from './evals-error.ts'
import type { Fixture } from './load-fixture.ts'

/**
 * Fingerprints what a fixture fixes before its first run: rubric, keep rule, checks and the
 * files in its checks folder, so none can be tuned to the results.
 *
 * @param fixture - The fixture.
 * @returns A SHA-256 hex digest.
 */
export function registrationOf(fixture: Fixture): string {
  const { rubric, keep, checks, checkFiles } = fixture
  return createHash('sha256')
    .update(JSON.stringify({ rubric, keep, checks, checkFiles }))
    .digest('hex')
}

/** A run as pre-registration sees it: where it is and the registration it was run under. */
export interface RegisteredRun {
  readonly dir: string
  /** Absent for a run recorded before registration existed. */
  readonly registration?: string | undefined
}

/**
 * Refuses to grade runs made under a different rubric, keep rule, checks or check scripts than
 * the fixture's now.
 *
 * @param fixture - The fixture as it stands.
 * @param runs - Its runs.
 * @throws EvalsError `not-registered` naming the first run whose registration differs.
 */
export function assertRegistered(fixture: Fixture, runs: readonly RegisteredRun[]): void {
  const current = registrationOf(fixture)
  const stale = runs.find((run) => run.registration !== current)
  if (stale !== undefined) {
    throw new EvalsError(
      'not-registered',
      `${fixture.name}'s rubric, keep rule, checks or check scripts changed after ${stale.dir} ran; ` +
        'restore them, or start a new fixture',
    )
  }
}
