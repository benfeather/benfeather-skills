// What Godot could load on each side of a change set: the rule a change's reach starts from.

import type { ChangeSet, Workspace } from 'dev-runtime'

import { sourceOf } from '../game-tests/reference-graph.ts'
import { ignoredIn, importedIn, inCheckout, loadable, loadableIn } from './place.ts'

/**
 * Whether Godot imports a place: no hidden folder on its path and no .gdignore above it, in the
 * checkout or on the set's before side.
 */
export const importedPlace = (ws: Workspace, set: ChangeSet, path: string): boolean =>
  importedIn((held) => set.heldBefore(held), path, new Map()) &&
  !ignoredIn(inCheckout(ws), path, new Map())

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
