import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import type { Exec } from './exec.ts'
import { git } from './git.ts'
import { PROJECT_SKILL_DIRS } from './harnesses/all.ts'
import type { Fixture } from './load-fixture.ts'
import { stripRepoSkills } from './strip-repo-skills.ts'

/**
 * Clones the fixture's repo into a new folder and checks out its pinned commit, detached. The
 * clone holds every object itself, even when the repo borrows some, so a sealed agent's git works.
 *
 * @param fixture - The fixture.
 * @param dir - The folder to clone into; it must not exist.
 * @param exec - Runs commands.
 * @throws EvalsError `command-failed` when the clone or checkout fails.
 */
export async function checkoutFixture(fixture: Fixture, dir: string, exec: Exec): Promise<void> {
  await git(exec, ['clone', '--quiet', '--no-checkout', '--dissociate', fixture.repo, dir])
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
 * Makes the clone an agent runs in: the fixture's repo at its pinned commit, cut loose from the
 * fixture by {@link detachFromFixture}, with every folder a supported harness loads a repo's
 * own skills from removed, so the agent sees only its condition's.
 *
 * @param fixture - The fixture.
 * @param dir - The folder to clone into; it must not exist.
 * @param exec - Runs commands.
 * @returns The skill folders removed, relative to the clone's root.
 * @throws EvalsError `command-failed` when git fails.
 */
export async function prepareRunClone(
  fixture: Fixture,
  dir: string,
  exec: Exec,
): Promise<readonly string[]> {
  await checkoutFixture(fixture, dir, exec)
  await detachFromFixture(dir, exec)
  return stripRepoSkills(dir, PROJECT_SKILL_DIRS, exec)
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
 * Tells whether a worktree's changes since its checked-out commit reach past some paths. A moved
 * file changes both its places, and a file git ignores counts like any other. Stages everything
 * to do so.
 *
 * @param dir - The worktree.
 * @param paths - The paths, as git pathspecs from its root; a folder covers what is under it.
 * @param exec - Runs commands.
 * @returns True when a file outside them all changed.
 * @throws EvalsError `command-failed` when git refuses a path.
 */
export async function changesOutside(
  dir: string,
  paths: readonly string[],
  exec: Exec,
): Promise<boolean> {
  await git(exec, ['-C', dir, 'add', '--all', '--force'])
  const elsewhere = ['.', ...paths.map((path) => `:(exclude)${path}`)]
  const listing = ['diff', '--cached', '--name-only', '--no-renames', 'HEAD', '--', ...elsewhere]
  return (await git(exec, ['-C', dir, ...listing])) !== ''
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
