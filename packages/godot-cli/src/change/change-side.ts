// One side of a change set, the state it compares: a commit's tree, the index, the working tree or
// a mark, and what that side holds at a path.

import { lstatSync, readFileSync, readlinkSync } from 'node:fs'
import { join } from 'node:path'

import { ToolError, type Workspace } from '@benfeather-skills/engine-runtime'

import { gitRun } from './change-git.ts'
import { deletedDigest, type Mark } from './mark.ts'

/** One side of a change set; a tree with no commit is the empty one before a first commit. */
export type Side =
  | { readonly kind: 'tree'; readonly commit: string | null }
  | { readonly kind: 'index' }
  | { readonly kind: 'worktree' }
  | { readonly kind: 'mark'; readonly mark: Mark }

/**
 * Whether `side` holds `path`.
 * @param ws - The checkout.
 * @param side - The side.
 * @param path - The path.
 * @returns Whether `side` holds `path`.
 */
export function sideHolds(ws: Workspace, side: Side, path: string): boolean {
  if (side.kind === 'tree')
    return side.commit !== null && gitRun(ws, ['cat-file', '-e', `${side.commit}:./${path}`]).ok
  if (side.kind === 'index') return gitRun(ws, ['ls-files', '-z', '--', path], true).out !== ''
  if (side.kind === 'worktree')
    return lstatSync(join(ws.root, path), { throwIfNoEntry: false }) !== undefined
  const digest = side.mark.digests[path]
  if (digest !== undefined) return digest !== deletedDigest
  return sideHolds(ws, { kind: 'tree', commit: side.mark.head }, path)
}

/**
 * Git's text of `object` (`<commit>:./<path>`, or `:./<path>` in the index); none when absent.
 * @param ws - The checkout.
 * @param object - The object.
 * @param index - Whether it reads the index git was given.
 * @returns Git's text of `object`.
 */
function gitText(ws: Workspace, object: string, index = false): string | undefined {
  const run = gitRun(ws, ['show', object], index)
  return run.ok ? run.out : undefined
}

/**
 * The working tree's text of `path`: a file's content or a link's target; none otherwise.
 * @param ws - The checkout.
 * @param path - The path.
 * @returns The working tree's text of `path`.
 */
function worktreeText(ws: Workspace, path: string): string | undefined {
  const full = join(ws.root, path)
  const stat = lstatSync(full, { throwIfNoEntry: false })
  if (stat?.isSymbolicLink() === true) return readlinkSync(full)
  return stat?.isFile() === true ? readFileSync(full, 'utf8') : undefined
}

/**
 * The text `side` holds at `path`; none when it holds no file there.
 *
 * @param ws - The checkout.
 * @param side - The side.
 * @param path - The path.
 * @returns The text `side` holds at `path`.
 * @throws ToolError MARK_TEXT_UNKNOWN for a path a mark holds only a digest of.
 */
export function sideText(ws: Workspace, side: Side, path: string): string | undefined {
  if (side.kind === 'tree')
    return side.commit === null ? undefined : gitText(ws, `${side.commit}:./${path}`)
  if (side.kind === 'index') return gitText(ws, `:./${path}`, true)
  if (side.kind === 'worktree') return worktreeText(ws, path)
  if (side.mark.digests[path] === undefined)
    return sideText(ws, { kind: 'tree', commit: side.mark.head }, path)
  throw new ToolError(
    'MARK_TEXT_UNKNOWN',
    `A mark keeps a digest of ${path}, not its text, so its text then cannot be read; compare commits or the working tree to read it.`,
    { path },
  )
}
