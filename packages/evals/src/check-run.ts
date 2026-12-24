import {
  type Amendment,
  readCheckRecord,
  recordChecksAgain,
  recordFirstChecks,
} from './check-record.ts'
import type { Fixture } from './load-fixture.ts'
import type { StoredRun } from './read-runs.ts'
import type { AgentContext } from './run-agent.ts'
import { type CheckResult, runChecks } from './run-checks.ts'

/** Whose checks a run gets, and what running them reaches. */
export interface Checking {
  /** The registration of the fixture as it stands. */
  readonly registration: string
  readonly context: AgentContext
}

/**
 * Finds what a fixture's checks found on a run, running and recording them only when they never
 * ran, so every scorecard reports the same results.
 *
 * @param fixture - The fixture, under whose registration the run stands.
 * @param run - The run.
 * @param checking - The fixture's registration and the context.
 * @returns Each check's outcome.
 * @throws EvalsError when the checks haven't run and can't, as {@link runChecks} says.
 */
export async function checkOnce(
  fixture: Fixture,
  run: Pick<StoredRun, 'dir' | 'diff' | 'checks'>,
  checking: Checking,
): Promise<readonly CheckResult[]> {
  const { registration, context } = checking
  const standing = run.checks.at(-1)
  if (standing !== undefined) return standing.results
  const results = await runChecks(fixture, run, context)
  const first = { at: context.now().toISOString(), registration, amendment: null, results }
  await recordFirstChecks(run.dir, first)
  // Another scorecard may have recorded its own first, and then those results stand.
  return checkOnce(fixture, { ...run, checks: await readCheckRecord(run.dir) }, checking)
}

/**
 * Runs a fixture's checks on a run again, and records what they find now after what they found
 * before.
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
  checking: Checking & { readonly amendment: Amendment | null },
): Promise<StoredRun> {
  const { registration, amendment, context } = checking
  const results = await runChecks(fixture, run, context)
  const next = { at: context.now().toISOString(), registration, amendment, results }
  return { ...run, checks: await recordChecksAgain(run.dir, run.checks, next) }
}
