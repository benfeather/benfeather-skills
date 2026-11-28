// What a change set reaches: everything, the paths Godot loads, or nothing, and why.

import { existsSync, readdirSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'

import type { Workspace } from 'dev-runtime'

import { gutAddon } from '../game-tests/run.ts'
import { classDeclaration } from '../import/class-cache.ts'
import { concludingMerge } from '../setup/concluding-merge.ts'
import { type ChangeSet } from './change-set.ts'
import { loadedAfter, loadedBefore, submoduleSeen } from './loads.ts'
import { type PathChange } from './path-change.ts'

/**
 * What a change set reaches: everything, when its reach can't be settled from the files alone; the
 * changed paths Godot loads, beside those it doesn't; or nothing, saying why.
 */
export type Reach =
  | { readonly kind: 'everything'; readonly reason: string; readonly set: ChangeSet }
  | {
      readonly kind: 'paths'
      readonly loaded: readonly PathChange[]
      readonly unloaded: readonly PathChange[]
      readonly set: ChangeSet
    }
  | { readonly kind: 'empty'; readonly reason: string; readonly set: ChangeSet }

const shown = 5

// Root files Godot reads; any other root file (package.json, a Markdown page) leaves the game as it is.
const engineRootFile =
  /\.(?:godot|cfg|gd|tscn|tres|res|import|gdshader|gdextension)$|^godot-dev\.json$/u

/** The paths in words, the first few by name. */
export function listed(paths: readonly string[]): string {
  const more = paths.length > shown ? ` and ${paths.length - shown} more` : ''
  return `${paths.slice(0, shown).join(', ')}${more}`
}

/** The class a script declares in its text, if any. */
const declared = (text: string | undefined) =>
  text === undefined ? undefined : classDeclaration.exec(text)?.[1]

/** Why a path, on either side of a change, reaches everything by where it lies. */
function placeReason(path: string): string | undefined {
  if (!path.includes('/') && engineRootFile.test(path))
    return `${path} is a project file every run reads`
  if (path.startsWith(gutAddon)) return `${path} is in GUT, which runs every test`
  return undefined
}

/** The files a folder holds in the checkout beside its own .gdignore, as checkout paths. */
function filesBeside(ws: Workspace, folder: string): string[] {
  const root = join(ws.root, folder)
  if (!existsSync(root)) return []
  return readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => !entry.isDirectory())
    .map((entry) => join(folder, entry.parentPath.slice(root.length + 1), entry.name))
    .filter((path) => path !== join(folder, '.gdignore'))
}

/**
 * Why an added or deleted .gdignore reaches everything: it hides files Godot imported, or shows it
 * files it never did. A folder that comes or goes whole, its .gdignore with it, hides and shows
 * nothing, so a deleted folder of concept art reaches no test (#257).
 */
function ignoreReason(ws: Workspace, set: ChangeSet, change: PathChange): string | undefined {
  const { path, difference, from } = change
  const shown = difference === 'deleted' ? path : from
  if (
    shown !== undefined &&
    basename(shown) === '.gdignore' &&
    filesBeside(ws, dirname(shown)).length > 0
  )
    return `${shown} is gone, showing its folder's files to Godot`
  if (difference === 'modified' || difference === 'deleted' || basename(path) !== '.gdignore')
    return undefined
  const fresh = new Set(
    set.paths.filter((other) => other.difference === 'added').map((other) => other.path),
  )
  return filesBeside(ws, dirname(path)).some((file) => !fresh.has(file))
    ? `${path} hides its folder's files from Godot`
    : undefined
}

/** Why a deleted or moved file reaches everything: a run could have loaded it. */
function lostReason(ws: Workspace, set: ChangeSet, change: PathChange): string | undefined {
  const { path, difference } = change
  const old = change.from ?? path
  if (!loadedBefore(ws, set, old)) return undefined
  return `${old} was ${difference === 'deleted' ? 'deleted' : `moved to ${path}`}, and a run could load it`
}

/**
 * Why a change takes away or retypes a file a run could have loaded. A submodule taken away is
 * judged by whether Godot saw it (submoduleSeen), never as a file.
 */
function goneReason(ws: Workspace, set: ChangeSet, change: PathChange): string | undefined {
  const { path, difference, entry } = change
  if (entry.before === 'submodule') return undefined
  if (difference === 'deleted' || difference === 'renamed') return lostReason(ws, set, change)
  const retyped = entry.before !== undefined && entry.after !== entry.before
  return retyped && loadedBefore(ws, set, path)
    ? `${path} changed from a ${entry.before} to a ${entry.after ?? 'nothing'}`
    : undefined
}

/** Why a modified file Godot loads reaches everything: a new uid or class_name. */
function renameReason(set: ChangeSet, { path, difference }: PathChange): string | undefined {
  if (difference !== 'modified') return undefined
  if (path.endsWith('.uid')) return `${path} gives a new uid`
  const before = declared(set.text(path, 'before'))
  return path.endsWith('.gd') && before !== declared(set.text(path, 'after'))
    ? `${path} changes its class_name`
    : undefined
}

/** Why one change reaches everything, if it does. */
function everythingReason(
  ws: Workspace,
  set: ChangeSet,
  change: PathChange,
  memo: Map<string, boolean>,
): string | undefined {
  const sides = change.from === undefined ? [change.path] : [change.from, change.path]
  for (const side of sides) {
    const reason = placeReason(side)
    if (reason !== undefined) return reason
  }
  if (submoduleSeen(ws, set, change))
    return `${change.path} is a submodule, whose changed files the change doesn't name`
  return (
    ignoreReason(ws, set, change) ??
    goneReason(ws, set, change) ??
    (loadedAfter(ws, change.path, memo) ? renameReason(set, change) : undefined)
  )
}

/** Whether a merge is being committed in the checkout the set lists. */
const merging = (ws: Workspace, set: ChangeSet) =>
  set.merging.length > 0 || (set.source.kind !== 'between' && concludingMerge(ws))

/**
 * What the change set's files reach, judged without asking whether a merge is being committed: the
 * place rule a commit's gate asks of its staged change, which a docs-only merge leaves alone.
 * Everything for a project file, GUT, a submodule where Godot imports, a .gdignore added to or
 * deleted from a folder that holds other files, a file a run could load deleted, moved or retyped
 * (judged on the before side), or a new uid or class_name; else the changed paths Godot loads, or
 * nothing when it loads none of them (or the set is empty), saying why.
 */
export function reachOfFiles(ws: Workspace, set: ChangeSet): Reach {
  if (set.emptyReason !== undefined) return { kind: 'empty', reason: set.emptyReason, set }
  const memo = new Map<string, boolean>()
  for (const change of set.paths) {
    const reason = everythingReason(ws, set, change, memo)
    if (reason !== undefined) return { kind: 'everything', reason, set }
  }
  // A submodule Godot saw reached everything above, so one left here is hidden from it, even under
  // tests/, where a file is run by its path.
  const loads = (change: PathChange) =>
    change.difference !== 'deleted' &&
    change.entry.after !== 'submodule' &&
    loadedAfter(ws, change.path, memo)
  const loaded = set.paths.filter((change) => loads(change))
  const unloaded = set.paths.filter((change) => !loads(change))
  if (loaded.length > 0) return { kind: 'paths', loaded, unloaded, set }
  const names = listed(unloaded.map((change) => change.path))
  return {
    kind: 'empty',
    reason: `Godot loads none of: ${names}; change a file it loads, or name what to run`,
    set,
  }
}

/**
 * What the change set reaches: everything for a merge being committed, whose incoming side the
 * set's files don't settle, else what its files reach (reachOfFiles).
 */
export function reachOf(ws: Workspace, set: ChangeSet): Reach {
  return set.emptyReason === undefined && merging(ws, set)
    ? { kind: 'everything', reason: 'a merge is being committed', set }
    : reachOfFiles(ws, set)
}
