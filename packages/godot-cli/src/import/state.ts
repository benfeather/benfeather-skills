import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'

import { files, type Workspace } from '@benfeather-skills/engine-runtime'

import { hiddenFromImport } from '../change/place.ts'
import { present } from '../core/narrow.ts'
import { lfsPointers } from '../setup/state.ts'
import { classCacheDrift, driftNames, type ClassDrift } from './class-cache.ts'
import { cacheEntry, destinations, md5 } from './import-output.ts'
import {
  changedPostImportScripts,
  editorPostImportFix,
  type ScriptChange,
} from './post-import-scripts.ts'

/** Godot's file index, including the version of its format. */
export const fileIndexPath = '.godot/editor/filesystem_cache10'

/**
 * Each imported source's .import file md5 at its last import, from Godot's file index: a
 * `::res://<dir>/::` line opens each folder, and a file's line holds the md5 in its eighth field.
 * @param root - The root folder.
 * @returns Each imported source's .import file md5 at its last import, from Godot's file index.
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

/**
 * The file in a private project's `.godot` naming the checkout whose import cache it holds, copied
 * with its times kept. It never goes back to a checkout (bringBackImport).
 */
export const cacheOriginPath = '.godot/godot_cli_cache_origin'

/**
 * Records `checkout` as the origin of the import cache just copied into `project`.
 * @param project - The project.
 * @param checkout - The checkout.
 */
export function recordCacheOrigin(project: string, checkout: string): void {
  writeFileSync(join(project, cacheOriginPath), checkout)
}

/**
 * The checkout whose import cache, times kept, `project` holds; undefined when none is recorded.
 * @param project - The project.
 * @returns The checkout whose import cache, times kept, `project` holds.
 */
function cacheOrigin(project: string): string | undefined {
  const path = join(project, cacheOriginPath)
  return existsSync(path) ? readFileSync(path, 'utf8') : undefined
}

/**
 * One scan's checkout, with Godot's file index read once, and only if a .import file needs it,
 * whether the cache's times are this checkout's, and for a staged tree, the files its content times
 * vouch for (Context's `snapshot`).
 */
type Scan = {
  readonly root: string
  readonly cacheRoot: string
  readonly ownTimes: boolean
  readonly settings: () => Map<string, string>
  readonly vouched: ReadonlyMap<string, number> | undefined
}

/**
 * Whether the source's time alone shows its bytes are those imported at `imported`: in place, a
 * time before its import, when the cache's times are this checkout's (another checkout's show
 * nothing); in a staged tree, the time its content times vouch for (verify/content-time.ts).
 * @param scan - The scan.
 * @param source - The source.
 * @param imported - The imported.
 * @returns Whether the source's time alone shows its bytes are those imported at `imported`.
 */
function timeShowsImported(scan: Scan, source: string, imported: number): boolean {
  const time = statSync(join(scan.root, source)).mtimeMs
  if (scan.vouched === undefined) return scan.ownTimes && time < imported
  const vouched = scan.vouched.get(source)
  return vouched !== undefined && time === vouched * 1000
}

/**
 * Whether the cache has the outputs for the current sidecar and source bytes.
 * @param scan - The scan.
 * @param source - The source.
 * @param importText - The import text.
 * @returns Whether the cache has the outputs for the current sidecar and source bytes.
 */
function isStale(scan: Scan, source: string, importText: string): boolean {
  if (destinations(importText).some((dest) => !existsSync(join(scan.cacheRoot, dest)))) return true
  const entry = join(scan.cacheRoot, cacheEntry(source))
  const imported = statSync(entry, { throwIfNoEntry: false })?.mtimeMs
  if (imported === undefined) return true

  // A staging tool can regenerate the settings without a dest_files list, or preserve their mtime.
  // Without the index's record of the settings imported, in place a .import file newer than its
  // import is stale; a staged tree's times come from content, not writes, so none stands in there.
  const settings = scan.settings().get(source)
  const sidecarSince = () => statSync(join(scan.root, `${source}.import`)).mtimeMs >= imported
  if (
    settings === undefined
      ? scan.vouched !== undefined || sidecarSince()
      : settings !== md5(importText)
  )
    return true
  if (timeShowsImported(scan, source, imported)) return false
  const checked = new Date(Date.now() - fileClockMs)
  const cached = /^source_md5="([0-9a-f]+)"/mu.exec(readFileSync(entry, 'utf8'))?.[1]
  if (cached !== md5(readFileSync(join(scan.root, source)))) return true
  if (scan.vouched === undefined && scan.ownTimes) recordChecked(entry, checked)
  return false
}

/** How far a file's time may trail the clock: Linux dates a write by its last tick, up to 10 ms old. */
const fileClockMs = 20

/**
 * Dates a cache entry by the moment its source's bytes were found to be those imported. A new
 * worktree's files are all younger than the cache it was given, so without this every engine run
 * there hashes every asset again. A source written since `checked` is younger still.
 * @param entry - The entry's .md5 file.
 * @param checked - A moment before the source was read, by the clock that dates files.
 */
function recordChecked(entry: string, checked: Readonly<Date>): void {
  try {
    utimesSync(entry, checked, checked)
  } catch {
    /* The next check hashes the source again. */
  }
}

/**
 * Has Godot check each asset's import against its .md5 file when it next scans the private project,
 * and reimport only those that don't match. Godot can otherwise skip that check when a rewrite
 * preserves the whole-second mtime; the update list drops those index entries. Godot writes an
 * asset's .md5 file last, and each file under another name first, so one an import was stopped in
 * the middle of never matches.
 * @param project - The project.
 * @param assets - The assets.
 */
export function recheckPrivateImports(project: string, assets: readonly string[]): void {
  if (assets.length === 0 || !existsSync(join(project, '.godot'))) return
  const editor = join(project, '.godot/editor')
  mkdirSync(editor, { recursive: true })
  appendFileSync(
    join(editor, 'filesystem_update4'),
    assets.map((source) => `res://${source}\n`).join(''),
  )
}

/**
 * Marks only the stale assets for reimport in the private project: Godot checks each
 * (recheckPrivateImports), and rebuilds the artifacts of one whose .md5 file is missing.
 * @param project - The project.
 * @param assets - The assets.
 */
export function invalidatePrivateImports(project: string, assets: readonly string[]): void {
  recheckPrivateImports(project, assets)
  for (const source of assets) rmSync(join(project, cacheEntry(source)), { force: true })
}

/**
 * The assets Godot would load from a stale import cache (.godot/imported/): each source whose
 * .import file names imported files the cache lacks, or whose bytes or import settings differ from
 * those it imported, as a merge, a pull or an asset rebuilt in place leaves them until the next
 * import. When the cache's times are this checkout's, its own or a private copy of it
 * (cacheOrigin), only potentially newer sources need hashing; in a staged tree, only those its
 * content times don't vouch for.
 *
 * @param ws - The checkout scanned.
 * @param options - Its options.
 * @param options.cacheRoot - The cache root.
 * @param options.vouched - The vouched.
 * @param options.paths - The checkout's files, when the caller has already listed them.
 * @param against - The project whose import cache is compared, the checkout's own by default, and a
 *   staged tree's vouched files (Context's `snapshot`), which a checkout in place lacks.
 * @returns The assets Godot would load from a stale import cache.
 */
export function staleImports(
  ws: Workspace,
  {
    cacheRoot = ws.root,
    vouched,
    paths = files(ws),
  }: Readonly<{
    cacheRoot?: string
    vouched?: ReadonlyMap<string, number> | undefined
    paths?: readonly string[]
  }> = {},
): string[] {
  const memo = new Map<string, boolean>()
  let settings: Map<string, string> | undefined
  const scan = {
    root: ws.root,
    cacheRoot,
    ownTimes: cacheRoot === ws.root || cacheOrigin(cacheRoot) === ws.root,
    settings: () => (settings ??= importedSettings(cacheRoot)),
    vouched,
  }
  return paths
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

/**
 * The stale assets with every source of a changed post-import script added, once each.
 * @param stale - The stale.
 * @param scripts - The scripts.
 * @returns The stale assets with every source of a changed post-import script added, once each.
 */
export const withScriptSources = (
  stale: readonly string[],
  scripts: readonly ScriptChange[],
): string[] => [...new Set([...stale, ...scripts.flatMap(({ sources }) => sources)])]

/**
 * The class cache's drift (classCacheDrift), the changed post-import scripts
 * (changedPostImportScripts) and the stale assets (staleImports, given a staged tree's `vouched`)
 * in one scan.
 * @param ws - The checkout.
 * @param vouched - The vouched.
 * @returns The class cache's drift.
 */
export function importCacheDrift(
  ws: Workspace,
  vouched?: ReadonlyMap<string, number>,
): ImportDrift {
  const paths = files(ws)
  const classDrift = classCacheDrift(ws, paths)
  const scripts = changedPostImportScripts(ws, paths)
  return {
    classDrift,
    classes: classDrift ? driftNames(classDrift) : [],
    scripts,
    assets: withScriptSources(staleImports(ws, { vouched, paths }), scripts),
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
 * @param ws - The checkout.
 * @returns What doctor reports of the import cache.
 */
export function importReadiness(ws: Workspace): ImportReadiness {
  const pointers = lfsPointers(ws)
  if (pointers.length > 0)
    return {
      ready: false,
      lfsPointers: pointers.slice(0, pathsInReport),
      next: 'Run godot-cli setup: it pulls the LFS files, then imports them.',
    }
  if (!existsSync(join(ws.root, '.godot')))
    return { ready: false, next: 'Run godot-cli setup: the checkout has no import cache.' }
  const paths = files(ws)
  const scripts = changedPostImportScripts(ws, paths)
  const stale = withScriptSources(staleImports(ws, { paths }), scripts)
  if (stale.length === 0) return { ready: true }
  return {
    ready: false,
    staleAssets: stale.slice(0, pathsInReport),
    ...(scripts.length > 0 ? { postImportScripts: scripts.map(({ script }) => script) } : {}),
    next:
      scripts.length > 0
        ? `Run godot-cli import; scenario run, test and engine run import them first. With an editor open: ${editorPostImportFix}`
        : 'Run godot-cli import (godot-cli editor refresh with an editor open); scenario run, test and engine run import them first.',
  }
}
