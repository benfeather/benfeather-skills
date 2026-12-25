import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import { EVALS_VARS } from './evals-vars.ts'
import type { Exec } from './exec.ts'
import { assertScriptsUnchanged, type Fixture } from './load-fixture.ts'
import { applyDiff, checkoutFixture } from './worktree.ts'

/** How long one command may run on a replayed outcome before it is killed, which fails it. */
const COMMAND_TIMEOUT_MS = 5 * 60 * 1000

/** What replaying a run reaches outside itself. */
export interface ReplayContext {
  readonly exec: Exec
  readonly parentEnv: Readonly<Record<string, string | undefined>>
}

/** A run's outcome, back on disk. */
export interface Replay {
  /** A fresh clone of the fixture at its pinned commit, with the run's diff applied. */
  readonly cwd: string
  /**
   * Runs a shell command in the clone, in the parent's environment plus `EVALS_WORKTREE` (the
   * clone), `EVALS_FIXTURE` (the fixture folder) and `EVALS_RUN` (the run folder, absolute).
   */
  readonly runScript: (script: string) => Promise<number>
}

/**
 * Replays a run's diff on a fresh clone of the fixture at its pinned commit, which is deleted
 * once it has been used.
 *
 * @param fixture - The fixture.
 * @param run - The run's folder and diff.
 * @param context - Commands and the parent environment.
 * @param use - What to do with the outcome; `runScript` gives it each command's exit code.
 * @returns What `use` gives.
 * @throws EvalsError `command-failed` when the clone fails or the diff does not apply, and
 *   `not-registered` when the check scripts were edited since the fixture was read.
 */
export async function withReplay<T>(
  fixture: Fixture,
  run: { readonly dir: string; readonly diff: string },
  context: ReplayContext,
  use: (replay: Replay) => Promise<T>,
): Promise<T> {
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
    const runScript = async (script: string): Promise<number> => {
      const options = { cwd, env, timeoutMs: COMMAND_TIMEOUT_MS }
      return (await exec(['sh', '-c', script], options)).exitCode
    }
    return await use({ cwd, runScript })
  } finally {
    await rm(work, { recursive: true, force: true })
  }
}
