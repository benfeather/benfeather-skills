import { join } from 'node:path'

import { amendmentsFor } from './amendment.ts'
import { checkAgain } from './check-run.ts'
import { inSequence } from './in-sequence.ts'
import type { Fixture } from './load-fixture.ts'
import { readRuns } from './read-runs.ts'
import { type Recheck, rechecksOf } from './rechecks.ts'
import { registrationOf, standingRegistration } from './registration.ts'
import type { CheckContext } from './run-checks.ts'
import { setReportsAside } from './write-scorecard.ts'

/** What a recheck did. */
export interface Rechecked {
  /** The registration the runs stand under now. */
  readonly registration: string
  readonly rechecks: readonly Recheck[]
  /** The names that scorecards of the replaced results, and the pools above them, now have. */
  readonly setAside: readonly string[]
}

/**
 * Replays a fixture's checks on its recorded runs and records what they find now, for a check
 * that misread the outcome or gave way on a busy machine. The results before stay on record.
 * When the fixture's checks changed since some runs were checked, those runs alone are amended
 * to them; when none did, every run's checks are replayed as they are.
 *
 * @param fixture - The fixture as it stands.
 * @param runsDir - Where run folders go, one subfolder per fixture.
 * @param context - Commands, clock, parent environment and who answers asked checks.
 * @returns What was rechecked.
 * @throws EvalsError `no-runs` when the fixture has none, `not-registered` when anything but the
 *   checks and check scripts changed since a run or no committed version of the fixture has the run's
 *   registration, before any check runs, and `command-failed` when a run's diff doesn't apply.
 */
export async function recheck(
  fixture: Fixture,
  runsDir: string,
  context: CheckContext,
): Promise<Rechecked> {
  const dir = join(runsDir, fixture.name)
  const runs = await readRuns(dir)
  const registration = registrationOf(fixture)
  const stale = runs.filter((run) => standingRegistration(run) !== registration)
  const chosen = await amendmentsFor(fixture, stale.length > 0 ? stale : runs, context.exec)
  const at = context.now().toISOString()
  const setAside = [
    ...(await setReportsAside(dir, 'scorecard', at)),
    ...(await setReportsAside(runsDir, 'pool', at)),
  ]
  const rechecked = await inSequence(chosen, ({ run, amendment }) =>
    checkAgain(fixture, run, { registration, amendment, context }),
  )
  return { registration, rechecks: rechecksOf(rechecked), setAside }
}
