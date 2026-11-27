import { lstatSync, readFileSync, readlinkSync } from 'node:fs'
import { join } from 'node:path'

import type { Workspace } from 'dev-runtime'

import { onStagedTree } from '../../src/verify/staged-tree.ts'

/** The staged gate's tree as `look` sees it, from inside the run. */
export const seen = <T>(ws: Workspace, look: (tree: Workspace) => T): Promise<T> =>
  onStagedTree(ws, (tree) => Promise.resolve(look(tree))) as Promise<T>

/** The staged gate's tree as `look` sees it once a Godot step asked for the checkout's times. */
export const seenCarried = <T>(ws: Workspace, look: (tree: Workspace) => T): Promise<T> =>
  onStagedTree(ws, async (tree, staged) => {
    await staged?.carryMtimes()
    return look(tree)
  }) as Promise<T>

/** What a path holds in a tree: its text, its link's target, or null when it is absent. */
export function held(tree: Workspace, path: string): string | null {
  const full = join(tree.root, path)
  const stat = lstatSync(full, { throwIfNoEntry: false })
  if (stat === undefined) return null
  if (stat.isSymbolicLink()) return `-> ${readlinkSync(full)}`
  return stat.isDirectory() ? 'dir' : readFileSync(full, 'utf8')
}
