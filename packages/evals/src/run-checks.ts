import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import { type AskContext, askCheck, type AskedResult } from './asked-check.ts'
import { EVALS_VARS } from './evals-vars.ts'
import { inSequence } from './in-sequence.ts'
import { assertScriptsUnchanged, type Fixture } from './load-fixture.ts'
import { applyDiff, checkoutFixture } from './worktree.ts'

/** How long one check may run before it counts as failed. */
const CHECK_TIMEOUT_MS = 5 * 60 * 1000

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
 * Replays a run's diff on a fresh clone of the fixture at its pinned commit and runs each of
 * the fixture's checks there, one at a time and in order, with `sh -c`, in the parent's
 * environment plus `EVALS_WORKTREE` (the clone), `EVALS_FIXTURE` (the fixture folder) and
 * `EVALS_RUN` (the run folder, absolute). An asked check asks a grader about the clone's text
 * instead. The clone is deleted afterwards.
 *
 * @param fixture - The fixture whose checks to run.
 * @param run - The run to check.
 * @param context - Commands, the parent environment and who answers asked checks.
 * @returns Each check's outcome, in the fixture's order.
 * @throws EvalsError `command-failed` when the clone fails or the diff does not apply,
 *   `not-registered` when the check scripts were edited since the fixture was read, and
 *   `grader-failed` or `no-credential` when an asked check can't be answered.
 */
export async function runChecks(
  fixture: Fixture,
  run: CheckedChange,
  context: CheckContext,
): Promise<CheckResult[]> {
  const { exec, parentEnv } = context
  await assertScriptsUnchanged(fixture, exec)
  const work = await realpath(await mkdtemp(join(tmpdir(), 'evals-checks-')))
  try {
    const cwd = join(work, 'repo')
    await checkoutFixture(fixture, cwd, exec)
    await applyDiff(cwd, run.diff, work, exec)
    const inherited = Object.entries(parentEnv).filter(
      (entry): entry is [string, string] => entry[1] !== undefined,
    )
    const env = {
      ...Object.fromEntries(inherited),
      [EVALS_VARS.worktree]: cwd,
      [EVALS_VARS.fixture]: fixture.dir,
      [EVALS_VARS.run]: resolve(run.dir),
    }
    return await inSequence(fixture.checks, async (check): Promise<CheckResult> => {
      if ('ask' in check) {
        return askCheck(check, { cwd, harness: run.record.harness }, context)
      }
      const { name, run: script } = check
      const { exitCode } = await exec(['sh', '-c', script], {
        cwd,
        env,
        timeoutMs: CHECK_TIMEOUT_MS,
      })
      return { name, passed: exitCode === 0, exitCode }
    })
  } finally {
    await rm(work, { recursive: true, force: true })
  }
}
