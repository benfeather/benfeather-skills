import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { git, type Workspace } from 'dev-runtime'

import { classDeclaration, hiddenFromImport } from '../import/class-cache.ts'
import { engineRootFile } from '../verify/staged.ts'
import { nativeResource, type ReferenceGraph, sourceOf, visible } from './reference-graph.ts'
import { gutAddon } from './run.ts'

// The changes whose reach can't be settled from the files alone, so every test runs.

/** A changed path and its git status letter (A, M, D, R, T, U); untracked files count as A. */
export interface Change {
  readonly path: string
  readonly status: string
}

/** The class a script declares in its text, if any. */
const declared = (text: string | undefined) =>
  text === undefined ? undefined : classDeclaration.exec(text)?.[1]

function baseText(ws: Workspace, base: string, path: string): string | undefined {
  try {
    return git(ws.root, ['show', `${base}:${path}`])
  } catch {
    return undefined
  }
}

/** Whether a modified script declares another class_name than it did at the change's base. */
function classChanged(ws: Workspace, base: string, path: string): boolean {
  return declared(readFileSync(join(ws.root, path), 'utf8')) !== declared(baseText(ws, base, path))
}

/** Why a modified file the graph holds makes every test run: a new uid or class_name. */
function modifiedReason(ws: Workspace, base: string, path: string): string | undefined {
  if (path.endsWith('.uid')) return `${path} gives a new uid`
  return path.endsWith('.gd') && classChanged(ws, base, path)
    ? `${path} changes its class_name`
    : undefined
}

/**
 * The submodules (gitlinks) the checkout's index holds: a change to one changes every file in it at
 * once, which the change's paths don't list.
 */
const gitlinks = (ws: Workspace): ReadonlySet<string> =>
  new Set(
    git(ws.root, ['ls-files', '--stage', '-z'])
      .split('\0')
      .filter((line) => line.startsWith('160000 '))
      .map((line) => line.slice(line.indexOf('\t') + 1)),
  )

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
export function couldLoad(ws: Workspace, base: string, path: string): boolean {
  if (path.startsWith('tests/')) return true
  if (!visible(path) || ignored(ws, base, path)) return false
  if (atBase(ws, base, `${path}.import`)) return true
  return path.includes('/') ? nativeResource.test(path) : path === 'project.godot'
}

/**
 * Why a file deleted or changed in kind since `base` makes every test run: it can't be read for
 * what it named, and a run could have loaded it, or the file its sidecar belongs to. Undefined for
 * one no run loads (a doc, a tool's file, a file in a hidden or .gdignore'd folder).
 */
function goneReason(ws: Workspace, base: string, { path, status }: Change): string | undefined {
  if (!couldLoad(ws, base, sourceOf(path))) return undefined
  return `${path} was ${status === 'D' ? 'deleted' : `changed in kind (git status ${status})`}`
}

/**
 * Why one change since `base` makes every test run, if it does: a change to a project file, GUT or
 * a submodule's commit, the deletion or change of kind of a file a run could load, or a new uid or
 * class_name on a file the graph holds.
 */
export function runsAll(
  ws: Workspace,
  graph: ReferenceGraph,
  base: string,
): (change: Change) => string | undefined {
  let submodules: ReadonlySet<string> | undefined
  return (change) => {
    const { path, status } = change
    if (!path.includes('/') && engineRootFile.test(path))
      return `${path} is a project file every test reads`
    if (path.startsWith(gutAddon)) return `${path} is in GUT, which runs every test`
    if ((submodules ??= gitlinks(ws)).has(path))
      return `${path} is a submodule, whose changed files the diff doesn't name`
    if (!['A', 'M'].includes(status)) return goneReason(ws, base, change)
    return status === 'M' && graph.has(sourceOf(path)) ? modifiedReason(ws, base, path) : undefined
  }
}
