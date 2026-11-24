// One side of a change set, the state it compares: a commit's tree, the index, the working tree or
// a mark, and what that side holds at a path.

import { lstatSync, readFileSync, readlinkSync } from 'node:fs'
import { join } from 'node:path'

import { gitRun } from './change-git.ts'
import { deletedDigest, type Mark } from './mark.ts'
import { ToolError } from './tool-error.ts'
import type { Workspace } from './workspace.ts'

/** One side of a change set; a tree with no commit is the empty one before a first commit. */
export type Side =
  | { readonly kind: 'tree'; readonly commit: string | null }
  | { readonly kind: 'index' }
  | { readonly kind: 'worktree' }
  | { readonly kind: 'mark'; readonly mark: Mark }

/** Whether `side` holds `path`. */
export function sideHolds(ws: Workspace, side: Side, path: string): boolean {
  switch (side.kind) {
    case 'tree':
      return side.commit !== null && gitRun(ws, ['cat-file', '-e', `${side.commit}:${path}`]).ok
    case 'index':
      return gitRun(ws, ['ls-files', '-z', '--', path], true).out !== ''
    case 'worktree':
      return lstatSync(join(ws.root, path), { throwIfNoEntry: false }) !== undefined
    case 'mark': {
      const digest = side.mark.digests[path]
      if (digest !== undefined) return digest !== deletedDigest
      return ws.hasGit && sideHolds(ws, { kind: 'tree', commit: side.mark.head }, path)
    }
    default:
      return side satisfies never
  }
}

/** Git's text of `object` (`<commit>:<path>`, or `:<path>` in the index); none when absent. */
function gitText(ws: Workspace, object: string, index = false): string | undefined {
  const run = gitRun(ws, ['show', object], index)
  return run.ok ? run.out : undefined
}

/** The working tree's text of `path`: a file's content or a link's target; none otherwise. */
function worktreeText(ws: Workspace, path: string): string | undefined {
  const full = join(ws.root, path)
  const stat = lstatSync(full, { throwIfNoEntry: false })
  if (stat?.isSymbolicLink() === true) return readlinkSync(full)
  return stat?.isFile() === true ? readFileSync(full, 'utf8') : undefined
}

/**
 * The text `side` holds at `path`; none when it holds no file there.
 *
 * @throws ToolError MARK_TEXT_UNKNOWN for a path a mark holds only a digest of.
 */
export function sideText(ws: Workspace, side: Side, path: string): string | undefined {
  switch (side.kind) {
    case 'tree':
      return side.commit === null ? undefined : gitText(ws, `${side.commit}:${path}`)
    case 'index':
      return gitText(ws, `:${path}`, true)
    case 'worktree':
      return worktreeText(ws, path)
    case 'mark':
      if (side.mark.digests[path] === undefined)
        return sideText(ws, { kind: 'tree', commit: side.mark.head }, path)
      throw new ToolError(
        'MARK_TEXT_UNKNOWN',
        `A mark keeps a digest of ${path}, not its text, so its text then cannot be read; compare commits or the working tree to read it.`,
        { path },
      )
    default:
      return side satisfies never
  }
}
