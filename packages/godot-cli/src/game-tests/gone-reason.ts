import { dirname } from 'node:path'

import { git, type Workspace } from 'dev-runtime'

import { hiddenFromImport } from '../import/class-cache.ts'
import { nativeResource, sourceOf, visible } from './reference-graph.ts'

// A file deleted or changed in kind can't be read for what it named, so one a run could have
// loaded makes every test run. Whether it could is judged at the change's base too, which still
// holds the file's sidecars and a .gdignore deleted with its folder.

/** Whether the tree at `base` holds the path. */
function atBase(ws: Workspace, base: string, path: string): boolean {
  try {
    git(ws.root, ['cat-file', '-e', `${base}:${path}`])
    return true
  } catch {
    return false
  }
}

/** Whether a .gdignore hides a folder on the path from Godot, in the checkout or at the base. */
function ignored(ws: Workspace, base: string, path: string): boolean {
  if (hiddenFromImport(ws, path, new Map())) return true
  for (let dir = dirname(path); dir !== '.'; dir = dirname(dir))
    if (atBase(ws, base, `${dir}/.gdignore`)) return true
  return false
}

/**
 * Whether a run could load the file: a test, run by its path, or one outside the hidden and
 * .gdignore'd folders that Godot imported (an .import beside it at the base) or loads natively.
 */
function couldLoad(ws: Workspace, base: string, path: string): boolean {
  if (path.startsWith('tests/')) return true
  if (!visible(path) || ignored(ws, base, path)) return false
  if (atBase(ws, base, `${path}.import`)) return true
  return path.includes('/') ? nativeResource.test(path) : path === 'project.godot'
}

/**
 * Why a file deleted or changed in kind since `base` makes every test run: a run could have loaded
 * it, or the file its sidecar belongs to. Undefined for one no run loads (a doc, a tool's file, a
 * file in a hidden or .gdignore'd folder).
 */
export function goneReason(
  ws: Workspace,
  base: string,
  { path, status }: Readonly<{ path: string; status: string }>,
): string | undefined {
  if (!couldLoad(ws, base, sourceOf(path))) return undefined
  return `${path} was ${status === 'D' ? 'deleted' : `changed in kind (git status ${status})`}`
}
