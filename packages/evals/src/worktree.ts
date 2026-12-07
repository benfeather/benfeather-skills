import type { Exec } from './exec.ts'
import { git } from './git.ts'
import type { Fixture } from './load-fixture.ts'

/**
 * Clones the fixture's repo into a new folder and checks out its pinned commit, detached.
 *
 * @param fixture - The fixture.
 * @param dir - The folder to clone into; it must not exist.
 * @param exec - Runs commands.
 * @throws EvalsError `command-failed` when the clone or checkout fails.
 */
export async function checkoutFixture(fixture: Fixture, dir: string, exec: Exec): Promise<void> {
  await git(exec, ['clone', '--quiet', '--no-checkout', fixture.repo, dir])
  await git(exec, ['-C', dir, 'checkout', '--quiet', '--detach', fixture.commit])
}

/**
 * Diffs a worktree against a commit: committed, staged, unstaged and untracked changes
 * alike. Stages everything to do so.
 *
 * @param dir - The worktree.
 * @param commit - The commit to diff against.
 * @param exec - Runs commands.
 * @returns The diff, binary-safe.
 */
export async function diffSince(dir: string, commit: string, exec: Exec): Promise<string> {
  await git(exec, ['-C', dir, 'add', '--all'])
  return git(exec, ['-C', dir, 'diff', '--cached', '--binary', commit])
}
