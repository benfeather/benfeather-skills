// The files a checkout holds that its HEAD lacks, from its change sets.

import { changeSet } from '../change/change-set.ts'
import { workspace } from './context.ts'
import { touchedPaths } from './touched-paths.ts'

/**
 * The files the checkout at root holds that its HEAD lacks: untracked files git doesn't ignore,
 * unstaged edits, and staged ones, each set on its own (a staged edit whose file is restored on
 * disk differs from HEAD only in the index). During a merge, `pending` leaves out the edits, which
 * are the merge's resolution, keeping the files the index lacks.
 *
 * @param root - The root folder.
 * @param pending - Whether pending.
 * @returns The files the checkout at root holds that its HEAD lacks.
 * @throws ToolError from changeSet: NOT_A_CHECKOUT, GIT_FAILED.
 */
export function uncommittedFiles(root: string, pending = false): string[] {
  const ws = workspace(root)
  const worktree = changeSet(ws, { kind: 'uncommitted' }).paths
  const staged = changeSet(ws, { kind: 'staged' }).paths
  if (pending) {
    const indexed = new Set(staged.map((change) => change.path))
    return worktree
      .filter((change) => change.difference === 'added' && !indexed.has(change.path))
      .map((change) => change.path)
  }
  return [...new Set([...staged, ...worktree].flatMap((change) => touchedPaths(change)))]
}
