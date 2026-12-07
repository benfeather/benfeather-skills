import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { EvalsError } from './evals-error.ts'
import type { Exec } from './exec.ts'
import type { Fixture } from './load-fixture.ts'

/**
 * Runs git, failing loudly.
 *
 * @param exec - Runs commands.
 * @param args - git's arguments.
 * @returns git's stdout.
 * @throws EvalsError `command-failed` when git exits non-zero.
 */
async function git(exec: Exec, args: readonly string[]): Promise<string> {
  const { exitCode, stdout, stderr } = await exec(['git', ...args])
  if (exitCode !== 0) {
    throw new EvalsError(
      'command-failed',
      `git ${args.join(' ')} exited ${exitCode}: ${stderr.trim()}`,
    )
  }
  return stdout
}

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

/**
 * Makes a folder an empty git repo.
 *
 * @param dir - The folder.
 * @param exec - Runs commands.
 * @throws EvalsError `command-failed` when git fails.
 */
export async function initRepo(dir: string, exec: Exec): Promise<void> {
  await git(exec, ['init', '--quiet', dir])
}

/**
 * Applies a diff made by {@link diffSince} to a worktree; an empty diff changes nothing.
 *
 * @param dir - The worktree.
 * @param diff - The diff.
 * @param scratch - A folder outside the worktree to hold the diff while git reads it.
 * @param exec - Runs commands.
 * @throws EvalsError `command-failed` when the diff does not apply.
 */
export async function applyDiff(
  dir: string,
  diff: string,
  scratch: string,
  exec: Exec,
): Promise<void> {
  if (diff === '') return
  const patch = join(scratch, 'run.patch')
  await writeFile(patch, diff)
  await git(exec, ['-C', dir, 'apply', '--binary', patch])
}
