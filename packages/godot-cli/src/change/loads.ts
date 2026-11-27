// What Godot could load on each side of a change set: the rule a change's reach starts from.

import { dirname } from 'node:path'

import type { ChangeSet, Workspace } from 'dev-runtime'

import { loadable, nativeResource, sourceOf, visible } from '../game-tests/reference-graph.ts'
import { hiddenFromImport } from '../import/class-cache.ts'

/** Whether a .gdignore hid a folder on the path on the set's before side. */
function ignoredBefore(set: ChangeSet, path: string): boolean {
  for (let dir = dirname(path); dir !== '.'; dir = dirname(dir))
    if (set.heldBefore(`${dir}/.gdignore`)) return true
  return false
}

/**
 * Whether Godot imports a place: no hidden folder on its path and no .gdignore above it, in the
 * checkout or on the set's before side.
 */
export const importedPlace = (ws: Workspace, set: ChangeSet, path: string): boolean =>
  visible(path) && !hiddenFromImport(ws, path, new Map()) && !ignoredBefore(set, path)

/**
 * Whether a run could have loaded the path (or the file its .import or .uid sidecar belongs to) on
 * the set's before side: a test, run by its path, or a file outside the hidden and .gdignore'd
 * folders (in the checkout or before) that Godot imported (an .import beside it) or loads
 * natively.
 */
export function loadedBefore(ws: Workspace, set: ChangeSet, path: string): boolean {
  const source = sourceOf(path)
  if (source.startsWith('tests/')) return true
  if (!importedPlace(ws, set, source)) return false
  if (set.heldBefore(`${source}.import`)) return true
  return source.includes('/') ? nativeResource.test(source) : source === 'project.godot'
}

/**
 * Whether a run can load the path (or the file its sidecar belongs to) in the checkout as it is;
 * `memo` caches each folder's .gdignore.
 */
export const loadedAfter = (ws: Workspace, path: string, memo: Map<string, boolean>): boolean =>
  loadable(ws, sourceOf(path), memo)
