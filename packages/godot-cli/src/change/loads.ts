// What Godot could load on each side of a change set: the rule a change's reach starts from.

import type { Workspace } from 'dev-runtime'

import { sourceOf } from '../game-tests/reference-graph.ts'
import { type ChangeSet } from './change-set.ts'
import { type PathChange } from './path-change.ts'
import { ignoredIn, importedIn, inCheckout, loadable, loadableIn } from './place.ts'

/**
 * Whether Godot saw the change's submodule on either side: its before entry imported on the set's
 * before side, or its after entry imported in the checkout. Each side is judged alone, as a
 * submodule never checked out leaves no files on disk for a .gdignore check to find.
 */
export function submoduleSeen(ws: Workspace, set: ChangeSet, change: PathChange): boolean {
  const { entry, path } = change
  const before = (held: string) => set.heldBefore(held)
  return (
    (entry.before === 'submodule' && importedIn(before, change.from ?? path, new Map())) ||
    (entry.after === 'submodule' && importedIn(inCheckout(ws), path, new Map()))
  )
}

/**
 * Whether a run could have loaded the path (or the file its .import or .uid sidecar belongs to) on
 * the set's before side: a test, run by its path, or a file outside the hidden and .gdignore'd
 * folders (in the checkout or before) that Godot imported (an .import beside it) or loads
 * natively.
 */
export function loadedBefore(ws: Workspace, set: ChangeSet, path: string): boolean {
  const source = sourceOf(path)
  if (source.startsWith('tests/')) return true
  return (
    !ignoredIn(inCheckout(ws), source, new Map()) &&
    loadableIn((held) => set.heldBefore(held), source, new Map())
  )
}

/**
 * Whether a run can load the path (or the file its sidecar belongs to) in the checkout as it is;
 * `memo` caches each folder's .gdignore.
 */
export const loadedAfter = (ws: Workspace, path: string, memo: Map<string, boolean>): boolean =>
  loadable(ws, sourceOf(path), memo)
