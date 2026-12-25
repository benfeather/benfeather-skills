import {
  type Amendment,
  readCheckRecord,
  recordChecksAgain,
  type RecordedChecks,
  recordFirstChecks,
} from './check-record.ts'
import { countBehaviours, type CountedRun } from './count-behaviours.ts'
import type { Fixture } from './load-fixture.ts'
import type { StoredRun } from './read-runs.ts'
import { type CheckContext, runChecks } from './run-checks.ts'

/** Whose checks a run gets, and what running them reaches. */
export interface Checking {
  /** The registration of the fixture as it stands. */
  readonly registration: string
  readonly context: CheckContext
}

/** Whose checks a run gets, and how they differ from those it was registered under. */
type Amending = Checking & { readonly amendment: Amendment | null }

/**
 * Runs a fixture's checks on a run and counts its behaviours in it.
 *
 * @param fixture - The fixture.
 * @param run - The run.
 * @param checking - The fixture's registration, the amendment and the context.
 * @returns The pass, to be recorded; without counts when the fixture declares none.
 */
async function makePass(
  fixture: Fixture,
  run: CountedRun,
  checking: Amending,
): Promise<RecordedChecks> {
  const { registration, amendment, context } = checking
  const results = await runChecks(fixture, run, context)
  const counts = await countBehaviours(fixture, run, context)
  const at = context.now().toISOString()
  return { at, registration, amendment, results, ...(counts.length > 0 ? { counts } : {}) }
}

/**
 * Finds what a fixture's checks and counts found on a run, making and recording that pass only
 * when none was made, so every scorecard reports the same results.
 *
 * @param fixture - The fixture, under whose registration the run stands.
 * @param run - The run.
 * @param checking - The fixture's registration and the context.
 * @returns The pass that stands.
 * @throws EvalsError when the checks haven't run and can't, as {@link runChecks} says.
 */
export async function checkOnce(
  fixture: Fixture,
  run: CountedRun & Pick<StoredRun, 'checks'>,
  checking: Checking,
): Promise<RecordedChecks> {
  const standing = run.checks.at(-1)
  if (standing !== undefined) return standing
  await recordFirstChecks(run.dir, await makePass(fixture, run, { ...checking, amendment: null }))
  // Another scorecard may have recorded its own first, and then those results stand.
  return checkOnce(fixture, { ...run, checks: await readCheckRecord(run.dir) }, checking)
}

/**
 * Runs a fixture's checks and counts on a run again, and records what they find now after what
 * they found before.
 *
 * @param fixture - The fixture as it stands.
 * @param run - The run.
 * @param checking - The fixture's registration, how its checks differ from those the run was
 *   registered under, and the context.
 * @returns The run with the results standing.
 * @throws EvalsError when the checks can't run, as {@link runChecks} says.
 */
export async function checkAgain(
  fixture: Fixture,
  run: StoredRun,
  checking: Amending,
): Promise<StoredRun> {
  const next = await makePass(fixture, run, checking)
  return { ...run, checks: await recordChecksAgain(run.dir, run.checks, next) }
}
