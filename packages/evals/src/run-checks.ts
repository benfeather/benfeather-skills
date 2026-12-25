import { type AskContext, askCheck, type AskedResult } from './asked-check.ts'
import { inSequence } from './in-sequence.ts'
import type { Fixture } from './load-fixture.ts'
import { withReplay } from './replay.ts'

/** A command check's outcome for one run. */
export interface CommandResult {
  readonly name: string
  readonly passed: boolean
  readonly exitCode: number
}

/** One check's outcome for one run. */
export type CheckResult = CommandResult | AskedResult

/** What checks reach outside themselves: commands, the environment they inherit, and a grader. */
export type CheckContext = AskContext

/** What checks are run on: a run's folder, its diff against the pinned commit, and whose run it is. */
export interface CheckedChange {
  readonly dir: string
  readonly diff: string
  readonly record: { readonly harness: string }
}

/**
 * Runs each of a fixture's checks on a run's outcome, all in the one clone {@link withReplay}
 * makes, one at a time and in order. An asked check asks a grader about the clone's text instead
 * of running a command.
 *
 * @param fixture - The fixture whose checks to run.
 * @param run - The run to check.
 * @param context - Commands, the parent environment and who answers asked checks.
 * @returns Each check's outcome, in the fixture's order.
 * @throws EvalsError as {@link withReplay} does, and `grader-failed` or `no-credential` when an asked check can't be answered.
 */
export async function runChecks(
  fixture: Fixture,
  run: CheckedChange,
  context: CheckContext,
): Promise<CheckResult[]> {
  return withReplay(fixture, run, context, async ({ cwd, runScript }) =>
    inSequence(fixture.checks, async (check): Promise<CheckResult> => {
      if ('ask' in check) {
        return askCheck(check, { cwd, harness: run.record.harness }, context)
      }
      const exitCode = await runScript(check.run)
      return { name: check.name, passed: exitCode === 0, exitCode }
    }),
  )
}
