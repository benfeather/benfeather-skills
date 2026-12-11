// The files godot-cli itself reads from the worktree, not from the private project, to decide what
// merge's checks run and how: the profile (godot-cli.json, which can swap GUT for a tests.command),
// the scenario manifest, its runner and each recipe's driver. A pinned project holds the commit's
// files alone, but these are read where they stand, so each must be the commit's own: one git
// ignores, or one that differs from the commit's, would decide a verdict on files a landing doesn't push.

import { existsSync } from 'node:fs'
import { join, relative } from 'node:path'

import { git, ToolError, type Workspace } from '@benfeather-skills/engine-runtime'

import { config } from '../../core/config.ts'
import { localPath, workspace } from '../../core/context.ts'
import { present } from '../../core/narrow.ts'
import { assertHolds } from '../../core/held-commit.ts'
import { scenarioRecipes } from '../../scenario/recipes.ts'

/**
 * The tree's blob at exactly `path`, or '' when it holds none there (nothing, or a folder).
 * @param worktree - The worktree.
 * @param tree - The tree.
 * @param path - The path.
 * @returns The tree's blob at exactly `path`, or '' when it holds none there.
 */
function blob(worktree: string, tree: string, path: string): string {
  const listed = git(worktree, ['ls-tree', '--full-tree', '-z', tree, '--', path])
  const match = /^\d+ blob (\S+)\t([^\0]*)/su.exec(listed)
  return match?.[2] === path ? present(match[1], 'the blob id') : ''
}

/**
 * Why the worktree's file at `path` isn't the tree's, or undefined when it is (or neither has it).
 * A committed file missing from disk where git sees no change (a sparse checkout, skip-worktree) is
 * one: godot-cli would decide without it.
 * @param worktree - The worktree.
 * @param tree - The tree.
 * @param path - The path.
 * @returns Why the worktree's file at `path` isn't the tree's, or undefined when it is.
 */
function stray(worktree: string, tree: string, path: string): string | undefined {
  const committed = blob(worktree, tree, path)
  const present = existsSync(join(worktree, path))
  if (committed === '')
    return present ? `${path} (not in the commit: ignored or untracked)` : undefined
  if (!present) return `${path} (in the commit, missing from disk)`
  return git(worktree, ['hash-object', '--', path]) === committed
    ? undefined
    : `${path} (differs from the commit's)`
}

/**
 * Refuses the stray ones among `paths`, each resolved as the loader resolves it (res:// too).
 * @param ws - The checkout.
 * @param tree - The tree.
 * @param paths - The paths.
 */
function assertCommitted(ws: Workspace, tree: string, paths: readonly string[]): void {
  const worktree = ws.root
  const resolved = paths.map((path) => relative(worktree, localPath(ws, path)))
  const files = [...new Set(resolved)].flatMap((path) => stray(worktree, tree, path) ?? [])
  if (files.length > 0)
    throw new ToolError(
      'INPUT_NOT_COMMITTED',
      `merge's checks would read ${files.join(', ')} from ${worktree}, which the commit doesn't hold as they stand, so they'd decide its verdict on files a landing doesn't push: commit them (or delete them), then run merge check, or land.sh, again.`,
      { worktree, files },
    )
}

/**
 * Refuses unless the files godot-cli reads to run merge's checks in the worktree are the tree's
 * own: the profile first (it names the rest), then the scenario manifest, its runner and each
 * recipe's driver.
 *
 * @param worktree - The worktree.
 * @param tree - The tree.
 * @throws ToolError INPUT_NOT_COMMITTED naming each one the tree lacks (an ignored or untracked
 *   file), holds otherwise, or holds where the worktree has none.
 */
export function assertInputsCommitted(worktree: string, tree: string): void {
  const ws = workspace(worktree)
  assertCommitted(ws, tree, ['godot-cli.json'])
  const scenarios = config(ws).scenarios
  if (scenarios === undefined) return
  assertCommitted(ws, tree, [scenarios.manifest, scenarios.runner])
  // A profile naming a manifest neither holds keeps no recipes yet.
  if (!existsSync(localPath(ws, scenarios.manifest))) return
  const drivers = Object.values(scenarioRecipes({ ws })).map((recipe) => recipe.script)
  assertCommitted(ws, tree, drivers)
}

/**
 * Refuses unless the worktree still holds the checked commit, clean, after `step`, with the files
 * godot-cli reads there to run the checks the commit's own.
 *
 * @param at - Where it is.
 * @param step - The step.
 * @throws ToolError HEAD_MOVED or UNCOMMITTED_CHANGES (held-commit.ts), INPUT_NOT_COMMITTED.
 */
export function assertHeld(
  at: Readonly<{ worktree: string; commit: string; tree: string }>,
  step: string,
): void {
  assertHolds(at.worktree, at.commit, step)
  assertInputsCommitted(at.worktree, at.tree)
}
