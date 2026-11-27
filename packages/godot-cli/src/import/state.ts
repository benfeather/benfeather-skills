import { createHash } from 'node:crypto'
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
} from 'node:fs'
import { basename, join } from 'node:path'

import { files, type Workspace } from 'dev-runtime'

import { hiddenFromImport } from '../change/place.ts'
import { present } from '../core/narrow.ts'
import { lfsPointers } from '../setup/state.ts'
import { classCacheDrift, driftNames, type ClassDrift } from './class-cache.ts'
import {
  changedPostImportScripts,
  recordPostImportScripts,
  type ScriptChange,
} from './post-import-scripts.ts'

/** A .import file's imported files, its dest_files list without the res:// prefix. */
function destinations(importText: string): string[] {
  const list = /^dest_files=\[(.*)\]/mu.exec(importText)?.[1] ?? ''
  return [...list.matchAll(/"res:\/\/([^"]+)"/gu)].map((match) => present(match[1], 'a path'))
}

const md5 = (data: string | Buffer): string => createHash('md5').update(data).digest('hex')

/**
 * The .md5 file Godot writes beside a source's imports, holding the source's md5 at its last
 * import: the import base path (`<file name>-<md5 of its res:// path>`) plus `.md5`.
 */
const cacheEntry = (source: string): string =>
  `.godot/imported/${basename(source)}-${md5(`res://${source}`)}.md5`

/** Godot's file index, including the version of its format. */
export const fileIndexPath = '.godot/editor/filesystem_cache10'

/**
 * Each imported source's .import file md5 at its last import, from Godot's file index: a
 * `::res://<dir>/::` line opens each folder, and a file's line holds the md5 in its eighth field.
 */
function importedSettings(root: string): Map<string, string> {
  const md5s = new Map<string, string>()
  if (!existsSync(join(root, fileIndexPath))) return md5s
  let dir = ''
  for (const line of readFileSync(join(root, fileIndexPath), 'utf8').split('\n')) {
    const fields = line.split('::')
    if (fields[0] === '' && fields[1]?.startsWith('res://') === true)
      dir = fields[1].slice('res://'.length)
    const settings = fields[7]?.split('<>')[5]
    if (settings !== undefined && settings !== '')
      md5s.set(`${dir}${present(fields[0], 'a path')}`, settings)
  }
  return md5s
}

/** One scan's checkout, with Godot's file index read once, and only if a .import file needs it. */
type Scan = {
  readonly root: string
  readonly cacheRoot: string
  readonly settings: () => Map<string, string>
}

/** Whether the cache has the outputs for the current sidecar and source bytes. */
function isStale(scan: Scan, source: string, importText: string): boolean {
  if (destinations(importText).some((dest) => !existsSync(join(scan.cacheRoot, dest)))) return true
  const entry = join(scan.cacheRoot, cacheEntry(source))
  const imported = statSync(entry, { throwIfNoEntry: false })?.mtimeMs
  if (imported === undefined) return true

  // A staging tool can regenerate the settings without a dest_files list, or preserve their mtime.
  const settings = scan.settings().get(source)
  const since = (path: string) => statSync(join(scan.root, path)).mtimeMs >= imported
  if (settings === undefined ? since(`${source}.import`) : settings !== md5(importText)) return true
  // Timestamps from a different checkout cannot establish that the source predates its import.
  if (scan.cacheRoot === scan.root && !since(source)) return false
  const cached = /^source_md5="([0-9a-f]+)"/mu.exec(readFileSync(entry, 'utf8'))?.[1]
  return cached !== md5(readFileSync(join(scan.root, source)))
}

/**
 * Marks only the stale assets for reimport in the private project. Godot can skip its hash check
 * when a rewrite preserves the whole-second mtime. The update list drops those index entries and
 * the missing .md5 files make Godot rebuild the artifacts when it rescans them.
 */
export function invalidatePrivateImports(project: string, assets: readonly string[]): void {
  if (assets.length === 0 || !existsSync(join(project, '.godot'))) return
  const editor = join(project, '.godot/editor')
  mkdirSync(editor, { recursive: true })
  appendFileSync(
    join(editor, 'filesystem_update4'),
    assets.map((source) => `res://${source}\n`).join(''),
  )
  for (const source of assets) rmSync(join(project, cacheEntry(source)), { force: true })
}

/**
 * Hands each changed post-import script's sources to the open editor's next rescan, since its scan
 * reimports a source only when the source or its .import file changes, never its script: drops the
 * source's .md5 entry, whose absence makes Godot's reimport test fail, and moves its .import file's
 * whole-second mtime on, so the scan runs that test. It then records the scripts' hashes, the
 * change now held by the missing entries, which staleImports reports until the editor reimports
 * them.
 *
 * @param ws - The checkout the editor has open.
 * @param scripts - The changed scripts, when the caller has them (changedPostImportScripts).
 * @returns The scripts it handed over.
 */
export function handScriptChangesToEditor(
  ws: Workspace,
  scripts: readonly ScriptChange[] = changedPostImportScripts(ws),
): readonly ScriptChange[] {
  for (const source of scripts.flatMap(({ sources }) => sources)) {
    rmSync(join(ws.root, cacheEntry(source)), { force: true })
    const settings = join(ws.root, `${source}.import`)
    const seconds = Math.floor(statSync(settings).mtimeMs / 1000)
    const moved = Math.max(Math.floor(Date.now() / 1000), seconds + 1)
    utimesSync(settings, moved, moved)
  }
  if (scripts.length > 0) recordPostImportScripts(ws)
  return scripts
}

/**
 * The assets Godot would load from a stale import cache (.godot/imported/): each source whose
 * .import file names imported files the cache lacks, or whose bytes or import settings differ from
 * those it imported, as a merge, a pull or an asset rebuilt in place leaves them until the next
 * import. When the cache is from this checkout, only potentially newer sources need hashing.
 */
export function staleImports(ws: Workspace, cacheRoot = ws.root): string[] {
  const memo = new Map<string, boolean>()
  let settings: Map<string, string> | undefined
  const scan = {
    root: ws.root,
    cacheRoot,
    settings: () => (settings ??= importedSettings(cacheRoot)),
  }
  return files(ws)
    .filter((path) => path.endsWith('.import') && !hiddenFromImport(ws, path, memo))
    .map((path) => ({ source: path.slice(0, -'.import'.length), path }))
    .filter(({ source, path }) => {
      if (!existsSync(join(ws.root, source))) return false
      const text = readFileSync(join(ws.root, path), 'utf8')
      return (
        !/^(?:valid=false|importer="(?:keep|skip)")$/mu.test(text) && isStale(scan, source, text)
      )
    })
    .map(({ source }) => source)
}

/**
 * What the import cache is out of step with: its class cache drift, by class, the post-import
 * scripts changed since its import, and the stale assets, each changed script's sources among
 * them.
 */
export interface ImportDrift {
  readonly classDrift: ClassDrift | null
  readonly classes: readonly string[]
  readonly scripts: readonly ScriptChange[]
  readonly assets: readonly string[]
}

/** The stale assets with every source of a changed post-import script added, once each. */
export const withScriptSources = (
  stale: readonly string[],
  scripts: readonly ScriptChange[],
): string[] => [...new Set([...stale, ...scripts.flatMap(({ sources }) => sources)])]

/**
 * The class cache's drift (classCacheDrift), the changed post-import scripts
 * (changedPostImportScripts) and the stale assets (staleImports) in one scan.
 */
export function importCacheDrift(ws: Workspace): ImportDrift {
  const classDrift = classCacheDrift(ws)
  const scripts = changedPostImportScripts(ws)
  return {
    classDrift,
    classes: classDrift ? driftNames(classDrift) : [],
    scripts,
    assets: withScriptSources(staleImports(ws), scripts),
  }
}

// How many paths doctor lists of each kind.
const pathsInReport = 20

/** Whether Godot can load the checkout as it stands, and if not, what it lacks and the fix. */
export type ImportReadiness =
  | { readonly ready: true }
  | {
      readonly ready: false
      readonly lfsPointers?: readonly string[]
      readonly staleAssets?: readonly string[]
      readonly postImportScripts?: readonly string[]
      readonly next: string
    }

/**
 * What doctor reports of the import cache: the LFS files still pointers, no cache at all, or the
 * assets changed since their import (staleImports) or whose post-import script changed since
 * (changedPostImportScripts), each with the command that readies it.
 */
export function importReadiness(ws: Workspace): ImportReadiness {
  const pointers = lfsPointers(ws)
  if (pointers.length > 0)
    return {
      ready: false,
      lfsPointers: pointers.slice(0, pathsInReport),
      next: 'Run godot-dev setup: it pulls the LFS files, then imports them.',
    }
  if (!existsSync(join(ws.root, '.godot')))
    return { ready: false, next: 'Run godot-dev setup: the checkout has no import cache.' }
  const scripts = changedPostImportScripts(ws)
  const stale = withScriptSources(staleImports(ws), scripts)
  if (stale.length === 0) return { ready: true }
  return {
    ready: false,
    staleAssets: stale.slice(0, pathsInReport),
    ...(scripts.length > 0 ? { postImportScripts: scripts.map(({ script }) => script) } : {}),
    next:
      scripts.length > 0
        ? 'Run godot-dev import; with an editor open, which reimports these sources only once import hands them to it, run godot-dev import, then godot-dev editor refresh. Scenario run, test and engine run import them first.'
        : 'Run godot-dev import (godot-dev editor refresh with an editor open); scenario run, test and engine run import them first.',
  }
}
