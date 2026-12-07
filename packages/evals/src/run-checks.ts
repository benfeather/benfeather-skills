import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { Exec } from './exec.ts'
import type { Fixture } from './load-fixture.ts'
import { applyDiff, checkoutFixture } from './worktree.ts'

/** How long one check may run before it counts as failed. */
const CHECK_TIMEOUT_MS = 5 * 60 * 1000

/** One check's outcome for one run. */
export interface CheckResult {
  readonly name: string
  readonly passed: boolean
}

/**
 * Replays a run's diff on a fresh clone of the fixture at its pinned commit and runs each of
 * the fixture's checks there, in order, with `sh -c`. The clone is deleted afterwards.
 *
 * @param fixture - The fixture whose checks to run.
 * @param diff - The run's diff against the pinned commit.
 * @param exec - Runs commands.
 * @returns Each check's outcome, in the fixture's order.
 * @throws EvalsError `command-failed` when the clone fails or the diff does not apply.
 */
export async function runChecks(
  fixture: Fixture,
  diff: string,
  exec: Exec,
): Promise<CheckResult[]> {
  const work = await realpath(await mkdtemp(join(tmpdir(), 'evals-checks-')))
  try {
    const cwd = join(work, 'repo')
    await checkoutFixture(fixture, cwd, exec)
    await applyDiff(cwd, diff, work, exec)
    const results: CheckResult[] = []
    for (const { name, run } of fixture.checks) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- each check may change files the next reads
      const { exitCode } = await exec(['sh', '-c', run], { cwd, timeoutMs: CHECK_TIMEOUT_MS })
      results.push({ name, passed: exitCode === 0 })
    }
    return results
  } finally {
    await rm(work, { recursive: true, force: true })
  }
}
