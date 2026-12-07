import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'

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
 * Cuts a clone made by {@link checkoutFixture} loose from the fixture it came from: removes
 * its `origin`, the one place such a clone records its source's path.
 *
 * @param dir - The clone.
 * @param exec - Runs commands.
 * @throws EvalsError `command-failed` when git fails.
 */
export async function detachFromFixture(dir: string, exec: Exec): Promise<void> {
  await git(exec, ['-C', dir, 'remote', 'remove', 'origin'])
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
