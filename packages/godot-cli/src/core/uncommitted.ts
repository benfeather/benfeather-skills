// The files a checkout holds that its HEAD lacks, from its change sets.

import { changeSet, type PathChange } from 'dev-runtime'

import { workspace } from './context.ts'

/** Every path a change touches: a rename's old path and its new one. */
const touched = (change: PathChange) =>
  change.from === undefined ? [change.path] : [change.from, change.path]

/**
 * The files the checkout at root holds that its HEAD lacks: untracked files git doesn't ignore,
 * unstaged edits, and staged ones, each set on its own (a staged edit whose file is restored on
 * disk differs from HEAD only in the index). During a merge, `pending` leaves out the edits, which
 * are the merge's resolution, keeping the files the index lacks.
 *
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
  return [...new Set([...staged, ...worktree].flatMap((change) => touched(change)))]
}
