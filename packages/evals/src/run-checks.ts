import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import { EVALS_VARS } from './evals-vars.ts'
import { inSequence } from './in-sequence.ts'
import type { Fixture } from './load-fixture.ts'
import type { StoredRun } from './read-runs.ts'
import type { AgentContext } from './run-agent.ts'
import { applyDiff, checkoutFixture } from './worktree.ts'

/** How long one check may run before it counts as failed. */
const CHECK_TIMEOUT_MS = 5 * 60 * 1000

/** One check's outcome for one run. */
export interface CheckResult {
  readonly name: string
  readonly passed: boolean
  readonly exitCode: number
}

/** What checks reach outside themselves: commands, and the environment they inherit. */
export type CheckContext = Pick<AgentContext, 'exec' | 'parentEnv'>

/**
 * Replays a run's diff on a fresh clone of the fixture at its pinned commit and runs each of
 * the fixture's checks there, one at a time and in order, with `sh -c`, in the parent's
 * environment plus `EVALS_WORKTREE` (the clone), `EVALS_FIXTURE` (the fixture folder) and
 * `EVALS_RUN` (the run folder, absolute). The clone is deleted afterwards.
 *
 * @param fixture - The fixture whose checks to run.
 * @param run - The run to check: its folder, and its diff against the pinned commit.
 * @param context - Commands and the parent environment.
 * @returns Each check's outcome, in the fixture's order.
 * @throws EvalsError `command-failed` when the clone fails or the diff does not apply.
 */
export async function runChecks(
  fixture: Fixture,
  run: Pick<StoredRun, 'dir' | 'diff'>,
  context: CheckContext,
): Promise<CheckResult[]> {
  const { exec, parentEnv } = context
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
    return await inSequence(fixture.checks, async ({ name, run: script }) => {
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
