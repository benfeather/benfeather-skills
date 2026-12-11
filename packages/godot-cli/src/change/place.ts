// Where Godot looks: the place rule a change's reach and every other caller ask of a path, in the
// checkout or in any tree a caller holds (a change set's before side, a commit's sources).

import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'

import type { Workspace } from '@benfeather-skills/engine-runtime'

/** Whether a tree holds a path: the checkout, a change set's before side, a commit's tree. */
export type Holds = (path: string) => boolean

/** What Godot loads that it doesn't import: its scripts, scenes, resources and settings files. */
const nativeResource = /\.(gd|gdshader|gdshaderinc|tscn|scn|tres|res|json|cfg|gdextension)$/u

/**
 * Whether the path is outside every hidden folder (and no hidden file), as all Godot sees is.
 * @param path - The path.
 * @returns Whether the path is outside every hidden folder.
 */
export const visible = (path: string): boolean =>
  !path.split('/').some((part) => part.startsWith('.'))

/**
 * Whether a folder above the path holds a .gdignore in the tree, so Godot skips it. `memo` caches
 * each folder's answer, so it serves one tree only.
 * @param holds - The holds.
 * @param path - The path.
 * @param memo - Each folder's answer, cached.
 * @returns Whether a folder above the path holds a .gdignore in the tree, so Godot skips it.
 */
export function ignoredIn(holds: Holds, path: string, memo: Map<string, boolean>): boolean {
  const dir = dirname(path)
  if (dir === '.' || dir === '') return false
  let ignored = memo.get(dir)
  if (ignored === undefined) {
    ignored = holds(`${dir}/.gdignore`) || ignoredIn(holds, dir, memo)
    memo.set(dir, ignored)
  }
  return ignored
}

/**
 * Whether Godot imports the path in the tree: no hidden folder on it and no .gdignore above it.
 * @param holds - The holds.
 * @param path - The path.
 * @param memo - Each folder's answer, cached.
 * @returns Whether Godot imports the path in the tree.
 */
export const importedIn = (holds: Holds, path: string, memo: Map<string, boolean>): boolean =>
  visible(path) && !ignoredIn(holds, path, memo)

/**
 * Whether a run can load the path in the tree: a test, run by its path, or a file Godot imports
 * (one with an .import beside it) or loads natively, outside the folders it ignores. A doc or a
 * tool's file (README.md, vitest.config.ts) is none.
 * @param holds - The holds.
 * @param path - The path.
 * @param memo - Each folder's answer, cached.
 * @returns Whether a run can load the path in the tree.
 */
export function loadableIn(holds: Holds, path: string, memo: Map<string, boolean>): boolean {
  if (path.startsWith('tests/')) return true
  if (!importedIn(holds, path, memo)) return false
  if (holds(`${path}.import`)) return true
  // At the root, the game's only own file is project.godot; the rest is the toolchain's.
  return path.includes('/') ? nativeResource.test(path) : path === 'project.godot'
}

/**
 * The checkout as a tree: the files on disk under its root.
 * @param ws - The checkout.
 * @returns The checkout as a tree.
 */
export const inCheckout =
  (ws: Workspace): Holds =>
  (path) =>
    existsSync(join(ws.root, path))

/**
 * Whether a .gdignore above the path hides it from Godot in the checkout (ignoredIn).
 * @param ws - The checkout.
 * @param path - The path.
 * @param memo - Each folder's answer, cached.
 * @returns Whether a .gdignore above the path hides it from Godot in the checkout.
 */
export const hiddenFromImport = (
  ws: Workspace,
  path: string,
  memo: Map<string, boolean>,
): boolean => ignoredIn(inCheckout(ws), path, memo)

/**
 * Whether a run can load the path in the checkout as it is (loadableIn).
 * @param ws - The checkout.
 * @param path - The path.
 * @param memo - Each folder's answer, cached.
 * @returns Whether a run can load the path in the checkout as it is.
 */
export const loadable = (ws: Workspace, path: string, memo: Map<string, boolean>): boolean =>
  loadableIn(inCheckout(ws), path, memo)
