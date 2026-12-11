// What Godot could load on each side of a change set: the rule a change's reach starts from.

import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { ToolError, files, type Workspace } from '@benfeather-skills/engine-runtime'

import { referenceGraph, sourceOf, type ReferenceGraph } from '../game-tests/reference-graph.ts'
import { type ChangeSet } from './change-set.ts'
import { type PathChange } from './path-change.ts'
import { ignoredIn, importedIn, inCheckout, loadable, loadableIn } from './place.ts'

/**
 * Whether Godot saw the change's submodule on either side: its before entry imported on the set's
 * before side, or its after entry imported in the checkout. Each side is judged alone, as a
 * submodule never checked out leaves no files on disk for a .gdignore check to find.
 * @param ws - The checkout.
 * @param set - The change set.
 * @param change - The change.
 * @returns Whether Godot saw the change's submodule on either side.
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
 * @param ws - The checkout.
 * @param set - The change set.
 * @param path - The path.
 * @returns Whether a run could have loaded the path.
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
 * @param ws - The checkout.
 * @param path - The path.
 * @param memo - Each folder's answer, cached.
 * @returns Whether a run can load the path.
 */
export const loadedAfter = (ws: Workspace, path: string, memo: Map<string, boolean>): boolean =>
  loadable(ws, sourceOf(path), memo)

/**
 * The reference graph as the tree stood on the set's before side: the checkout's files with the
 * set's changes taken back (what it added gone, what it deleted or moved back where it was, each
 * changed file read as it was). Undefined when the before side's text can't be read, as a mark
 * keeps only digests.
 * @param ws - The checkout.
 * @param set - The change set.
 * @returns The reference graph as the tree stood on the set's before side.
 */
export function beforeGraph(ws: Workspace, set: ChangeSet): ReferenceGraph | undefined {
  const after = new Set(set.paths.map((change) => change.path))
  const changed = new Set(
    set.paths.flatMap((change) =>
      change.difference === 'added' ? [] : [change.from ?? change.path],
    ),
  )
  const paths = [...files(ws).filter((path) => !after.has(path)), ...changed]
  const checkout = (path: string) => readFileSync(join(ws.root, path), 'utf8')
  try {
    return referenceGraph(ws, {
      paths,
      text: (path) => (changed.has(path) ? (set.text(path, 'before') ?? '') : checkout(path)),
    })
  } catch (error) {
    if (error instanceof ToolError && error.code === 'MARK_TEXT_UNKNOWN') return undefined
    throw error
  }
}
