// What a change set reaches: everything, the paths Godot loads, or nothing, and why.

import { existsSync, readdirSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'

import type { Workspace } from '@benfeather-skills/engine-runtime'

import { reached, sourceOf, type ReferenceGraph } from '../game-tests/reference-graph.ts'
import { gutAddon } from '../game-tests/run.ts'
import { classDeclaration } from '../import/class-cache.ts'
import { concludingMerge } from '../setup/concluding-merge.ts'
import { type ChangeSet } from './change-set.ts'
import { beforeGraph, loadedAfter, loadedBefore, submoduleSeen } from './loads.ts'
import { type PathChange } from './path-change.ts'

/**
 * What a change set reaches: everything, when its reach can't be settled from the files alone; the
 * changed paths Godot loads, beside those it doesn't; or nothing, saying why. A deleted path in
 * `loaded` is one the before side's reference graph (`before`) reached, and reaches what loaded it
 * there (readBefore).
 */
export type Reach =
  | { readonly kind: 'everything'; readonly reason: string; readonly set: ChangeSet }
  | {
      readonly kind: 'paths'
      readonly loaded: readonly PathChange[]
      readonly unloaded: readonly PathChange[]
      readonly set: ChangeSet
      readonly before?: ReferenceGraph
    }
  | { readonly kind: 'empty'; readonly reason: string; readonly set: ChangeSet }

const shown = 5

// Root files Godot reads; any other root file (package.json, a Markdown page) leaves the game as it is.
const engineRootFile =
  /\.(?:godot|cfg|gd|tscn|tres|res|import|gdshader|gdextension)$|^godot-cli\.json$/u

/**
 * The paths in words, the first few by name.
 * @param paths - The paths.
 * @returns The paths in words, the first few by name.
 */
export function listed(paths: readonly string[]): string {
  const more = paths.length > shown ? ` and ${paths.length - shown} more` : ''
  return `${paths.slice(0, shown).join(', ')}${more}`
}

/**
 * The class a script declares in its text, if any.
 * @param text - The text.
 * @returns The class a script declares in its text, if any.
 */
const declared = (text: string | undefined) =>
  text === undefined ? undefined : classDeclaration.exec(text)?.[1]

/**
 * Why a path, on either side of a change, reaches everything by where it lies.
 * @param path - The path.
 * @returns Why a path, on either side of a change, reaches everything by where it lies.
 */
function placeReason(path: string): string | undefined {
  if (!path.includes('/') && engineRootFile.test(path))
    return `${path} is a project file every run reads`
  if (path.startsWith(gutAddon)) return `${path} is in GUT, which runs every test`
  return undefined
}

/**
 * The files a folder holds in the checkout beside its own .gdignore, as checkout paths.
 * @param ws - The checkout.
 * @param folder - The folder.
 * @returns The files a folder holds in the checkout beside its own .gdignore, as checkout paths.
 */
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
 * @param ws - The checkout.
 * @param set - The change set.
 * @param change - The change.
 * @returns Why an added or deleted .gdignore reaches everything.
 */
function ignoreReason(ws: Workspace, set: ChangeSet, change: PathChange): string | undefined {
  const { path, difference, from } = change
  const named = difference === 'deleted' ? path : from
  if (
    named !== undefined &&
    basename(named) === '.gdignore' &&
    filesBeside(ws, dirname(named)).length > 0
  )
    return `${named} is gone, showing its folder's files to Godot`
  if (difference === 'modified' || difference === 'deleted' || basename(path) !== '.gdignore')
    return undefined
  const fresh = new Set(
    set.paths.filter((other) => other.difference === 'added').map((other) => other.path),
  )
  return filesBeside(ws, dirname(path)).some((file) => !fresh.has(file))
    ? `${path} hides its folder's files from Godot`
    : undefined
}

/**
 * Why a change moves or retypes a file a run could have loaded. A submodule taken away is judged by
 * whether Godot saw it (submoduleSeen), never as a file; a deleted file reaches what loaded it
 * (deletedReach).
 * @param ws - The checkout.
 * @param set - The change set.
 * @param change - The change.
 * @returns Why a change moves or retypes a file a run could have loaded.
 */
function goneReason(ws: Workspace, set: ChangeSet, change: PathChange): string | undefined {
  const { path, difference, entry, from } = change
  if (entry.before === 'submodule' || difference === 'deleted') return undefined
  if (difference === 'renamed')
    return from !== undefined && loadedBefore(ws, set, from)
      ? `${from} was moved to ${path}, and a run could load it`
      : undefined
  const { before, after } = entry
  const retyped = before !== undefined && after !== undefined && after !== before
  return retyped && loadedBefore(ws, set, path)
    ? `${path} changed from a ${before} to a ${after}`
    : undefined
}

/**
 * The deleted files a run could have loaded, and the before side's reference graph to judge them
 * by, drawn only when there are some; the graph is undefined when it can't be drawn, as a mark's
 * text is unknown.
 * @param ws - The checkout.
 * @param set - The change set.
 * @returns The deleted files a run could have loaded, and the before side's reference graph to
 *   judge them by.
 */
function deletedLoads(ws: Workspace, set: ChangeSet) {
  const lost = set.paths.filter(
    (change) =>
      change.difference === 'deleted' &&
      change.entry.before !== 'submodule' &&
      loadedBefore(ws, set, change.path),
  )
  return { lost, graph: lost.length === 0 ? undefined : beforeGraph(ws, set) }
}

/**
 * The files the graph's files name, less those the change deletes: what a run could still ask for.
 * @param graph - The graph.
 * @param set - The change set.
 * @returns The files the graph's files name, less those the change deletes.
 */
function namedByKept(graph: ReferenceGraph, set: ChangeSet): Set<string> {
  const deleted = new Set(
    set.paths.filter((change) => change.difference === 'deleted').map((change) => change.path),
  )
  const named = new Set<string>()
  for (const [from, targets] of graph)
    if (!deleted.has(from)) for (const to of targets) named.add(to)
  return named
}

/**
 * Why the deleted files reach nothing: no file that stays named them before the change.
 * @param dropped - The dropped.
 * @returns Why the deleted files reach nothing.
 */
function unnamedReason(dropped: readonly PathChange[]): string {
  const one = dropped.length === 1
  return `${listed(dropped.map((change) => change.path))} ${one ? 'was' : 'were'} deleted, and no remaining file referenced ${one ? 'it' : 'them'} before the change`
}

/**
 * What a run from `roots` loaded, before the change, of the deleted paths the reach loads (their
 * sources, as a sidecar's run loads its source): none when it loads no deleted path.
 * @param reach - The reach.
 * @param roots - The roots.
 * @returns What a run from `roots` loaded, before the change, of the deleted paths the reach loads.
 */
export function readBefore(reach: Reach, roots: readonly string[]): Set<string> {
  if (reach.kind !== 'paths' || reach.before === undefined) return new Set()
  const gone = new Set(
    reach.loaded
      .filter((change) => change.difference === 'deleted')
      .map((change) => sourceOf(change.path)),
  )
  return new Set([...reached(reach.before, roots)].filter((path) => gone.has(path)))
}

/**
 * Why a modified file Godot loads reaches everything: a new uid or class_name.
 * @param set - The change set.
 * @param pathChange - The path change.
 * @param pathChange.path - The path.
 * @param pathChange.difference - The difference.
 * @returns Why a modified file Godot loads reaches everything.
 */
function renameReason(set: ChangeSet, { path, difference }: PathChange): string | undefined {
  if (difference !== 'modified') return undefined
  if (path.endsWith('.uid')) return `${path} gives a new uid`
  const before = declared(set.text(path, 'before'))
  return path.endsWith('.gd') && before !== declared(set.text(path, 'after'))
    ? `${path} changes its class_name`
    : undefined
}

/**
 * Why one change reaches everything, if it does.
 * @param ws - The checkout.
 * @param set - The change set.
 * @param change - The change.
 * @param memo - Each folder's answer, cached.
 * @returns Why one change reaches everything, if it does.
 */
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

/**
 * Whether a merge is being committed in the checkout the set lists.
 * @param ws - The checkout.
 * @param set - The change set.
 * @returns Whether a merge is being committed in the checkout the set lists.
 */
const merging = (ws: Workspace, set: ChangeSet) =>
  set.merging.length > 0 || (set.source.kind !== 'between' && concludingMerge(ws))

/**
 * What the change set's files reach, judged without asking whether a merge is being committed: the
 * place rule a commit's gate asks of its staged change, which a docs-only merge leaves alone.
 * Everything for a project file, GUT, a submodule where Godot imports, a .gdignore added to or
 * deleted from a folder that holds other files, a file a run could load moved or retyped (judged on
 * the before side), or a new uid or class_name; else the changed paths Godot loads, or nothing when
 * it loads none of them (or the set is empty), saying why.
 *
 * A deleted file a run could load reaches only what loaded it as the tree stood before the change:
 * it is loaded when a file the change keeps named it (it or its sidecar's source) in the before
 * side's reference graph, and reaches the runs that graph took to it (readBefore); else it reaches
 * nothing. A stale static reference still fails the gate's link and load checks, and a path built
 * at run time (a DirAccess scan, a load() of a built string) is caught by the full set at landing.
 * Where the before side's text is unknown (a mark), it reaches everything.
 * @param ws - The checkout.
 * @param set - The change set.
 * @returns What the change set's files reach, judged without asking whether a merge is being
 *   committed.
 */
export function reachOfFiles(ws: Workspace, set: ChangeSet): Reach {
  if (set.emptyReason !== undefined) return { kind: 'empty', reason: set.emptyReason, set }
  const memo = new Map<string, boolean>()
  for (const change of set.paths) {
    const reason = everythingReason(ws, set, change, memo)
    if (reason !== undefined) return { kind: 'everything', reason, set }
  }
  const { lost, graph } = deletedLoads(ws, set)
  const first = lost[0]
  if (first !== undefined && graph === undefined)
    return { kind: 'everything', reason: `${first.path} was deleted, and a run could load it`, set }
  const named = graph === undefined ? new Set<string>() : namedByKept(graph, set)
  const dropped = lost.filter((change) => !named.has(sourceOf(change.path)))
  // A submodule Godot saw reached everything above, so one left here is hidden from it, even under
  // tests/, where a file is run by its path.
  const loads = (change: PathChange) =>
    change.difference === 'deleted'
      ? lost.includes(change) && !dropped.includes(change)
      : change.entry.after !== 'submodule' && loadedAfter(ws, change.path, memo)
  const loaded = set.paths.filter((change) => loads(change))
  const unloaded = set.paths.filter((change) => !loads(change))
  if (loaded.length > 0)
    return {
      kind: 'paths',
      loaded,
      unloaded,
      set,
      ...(graph === undefined ? {} : { before: graph }),
    }
  const unseen = unloaded.filter((change) => !dropped.includes(change))
  const reasons = [
    ...(unseen.length > 0 ? [`Godot loads none of: ${listed(unseen.map((c) => c.path))}`] : []),
    ...(dropped.length > 0 ? [unnamedReason(dropped)] : []),
  ]
  return {
    kind: 'empty',
    reason: `${reasons.join('; ')}; change a file it loads, or name what to run`,
    set,
  }
}

/**
 * What the change set reaches: everything for a merge being committed, whose incoming side the
 * set's files don't settle, else what its files reach (reachOfFiles).
 * @param ws - The checkout.
 * @param set - The change set.
 * @returns What the change set reaches.
 */
export function reachOf(ws: Workspace, set: ChangeSet): Reach {
  return set.emptyReason === undefined && merging(ws, set)
    ? { kind: 'everything', reason: 'a merge is being committed', set }
    : reachOfFiles(ws, set)
}
