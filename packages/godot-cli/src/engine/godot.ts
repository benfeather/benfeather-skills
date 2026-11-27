import {
  constants,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { join, sep } from 'node:path'

import { files, ToolError } from 'dev-runtime'

import { config, helperRoot } from '../core/config.ts'
import { editorPids } from '../core/editors.ts'
import type { Context } from '../core/operations.ts'
import { bringBackImport, planImport, restoreInvalidImports, runImport } from '../import/run.ts'
import { handScriptChangesToEditor, importCacheDrift, type ImportDrift } from '../import/state.ts'
import { requireSetup } from '../setup/state.ts'
import { fillPinned, leftOut } from './pinned-project.ts'

export const testErrors = /SCRIPT ERROR|leaked at exit|still in use at exit/u
export const compileErrors =
  /SCRIPT ERROR: (?:Parse|Compile) Error|Failed to load script|(?:Parse|Compile) Error:/u

export function ignoreGenerated(ctx: Context): void {
  const temporary = join(ctx.ws.root, '.tmp')
  if (existsSync(temporary)) writeFileSync(join(temporary, '.gitignore'), '*\n')
  const library = config(ctx.ws).policies.libraryPath ?? ''
  for (const folder of [
    '.tmp',
    'node_modules',
    'build',
    '.direnv',
    '.fallow',
    ...(library === '' ? [] : [library]),
  ]) {
    const path = join(ctx.ws.root, folder)
    if (existsSync(path)) writeFileSync(join(path, '.gdignore'), '')
  }
}

export function isolatedSettings(text: string): string {
  return text
    .replaceAll(/^(MCPRuntimeServer)=.*\n/gmu, '')
    .replace(/(\[editor_plugins\]\s*\n)([\s\S]*?)(?=\n\[|$)/u, '$1enabled=PackedStringArray()\n')
}

// Each job gets its own project settings and cache. Source paths retain their res:// names: links
// to the checkout's top-level entries, or, in a run started on pinned sources (merge's checks), a
// reflink copy of each file of that tree alone (engine/pinned-project.ts). A reflink cache copy is
// cheap on supporting filesystems and never aliases writable cache files. The import cache is the
// checkout's either way: a runtime input, which no tree holds.
export function engineProject(ctx: Context, name = 'project'): string {
  if (!ctx.job) throw new ToolError('INTERNAL_ERROR', 'Engine operations require a job.')
  const root = join(ctx.job.directory, name)
  mkdirSync(root, { recursive: true })
  let pinned: boolean
  try {
    pinned = fillPinned(root, { checkout: ctx.ws.root, env: ctx.env }, (message) => {
      process.stderr.write(`godot-dev: warning: ${message}\n`)
    })
  } catch (error) {
    // A refused source leaves no half-filled project behind in the job.
    rmSync(root, { recursive: true, force: true })
    throw error
  }
  if (!pinned)
    for (const entry of readdirSync(ctx.ws.root)) {
      if (leftOut(entry)) continue
      const target = join(root, entry)
      if (!existsSync(target)) symlinkSync(join(ctx.ws.root, entry), target)
    }
  symlinkSync(helperRoot, join(root, 'godot_dev_tools'))
  writeFileSync(
    join(root, 'project.godot'),
    isolatedSettings(readFileSync(join(ctx.ws.root, 'project.godot'), 'utf8')),
  )
  if (existsSync(join(ctx.ws.root, '.godot')))
    cpSync(join(ctx.ws.root, '.godot'), join(root, '.godot'), {
      recursive: true,
      mode: constants.COPYFILE_FICLONE,
      // staleImports dates each import by its .md5 file, which only a reimport may move on.
      preserveTimestamps: true,
      filter: notEditorLayout,
    })
  return root
}

/** Runs the action on a private engine project (see engineProject), removing the project after. */
export async function inEngineProject<T>(
  ctx: Context,
  name: string,
  action: (project: string) => Promise<T>,
): Promise<T> {
  const project = engineProject(ctx, name)
  try {
    return await action(project)
  } finally {
    rmSync(project, { recursive: true, force: true })
  }
}

// The editor layout lists the scenes a human left open. A headless editor given it reopens them,
// logging their engine errors as its own, and copying it back would overwrite the human's layout.
function notEditorLayout(source: string): boolean {
  return !source.endsWith(`${sep}editor${sep}editor_layout.cfg`)
}

function assertEditorImports(ctx: Context): void {
  const missing: string[] = []
  for (const path of files(ctx.ws).filter((p) => p.endsWith('.import'))) {
    const text = readFileSync(join(ctx.ws.root, path), 'utf8')
    const paths = /^dest_files=\[(.*)\]/mu.exec(text)?.[1]?.match(/"res:\/\/([^"]+)"/gu) ?? []
    for (const dest of paths)
      if (!existsSync(join(ctx.ws.root, dest.slice(7, -1)))) missing.push(path)
  }
  if (missing.length > 0)
    throw new ToolError(
      'EDITOR_IMPORT_PENDING',
      'The open editor must import these assets.',
      missing,
      { retryable: true },
    )
}

/** Refreshes the checkout's import cache from a private headless project. */
export async function importProject(
  ctx: Context,
  staleAssets?: readonly string[],
): Promise<object> {
  requireSetup(ctx.ws, { importing: true })
  ignoreGenerated(ctx)
  if (editorPids(ctx.ws).length > 0) {
    const scripts = handScriptChangesToEditor(ctx.ws)
    assertEditorImports(ctx)
    const reason = 'The open editor owns the import cache.'
    if (scripts.length === 0) return { skipped: true, reason }
    return {
      skipped: true,
      reason,
      postImportScripts: scripts,
      next: 'Run godot-dev editor refresh: its rescan reimports the sources of these changed post-import scripts.',
    }
  }
  const project = engineProject(ctx, 'import_project')
  try {
    // Godot writes .import files through the private project's links.
    const restored = restoreInvalidImports(ctx.ws).length
    const plan = planImport(ctx, project, staleAssets)
    const { attempts, warnings, warningCount } = await runImport(ctx, project, plan)
    bringBackImport(ctx.ws, project, notEditorLayout)
    return {
      imported: true,
      attempts,
      recovered: attempts > 1,
      ...(plan.seededFrom === undefined ? {} : { seededFrom: plan.seededFrom }),
      ...(plan.scripts.length > 0 ? { postImportScripts: plan.scripts } : {}),
      ...(restored > 0 ? { restoredImports: restored } : {}),
      ...(warnings.length > 0 ? { warnings, warningCount } : {}),
    }
  } finally {
    rmSync(project, { recursive: true, force: true })
  }
}

export interface ImportCacheReport {
  /** The cache was stale and this run imported the project before starting the engine. */
  readonly imported: true
  /** The classes the class cache lacked, misplaced or still listed after their scripts dropped them. */
  readonly classes?: readonly string[]
  /**
   * The assets whose import was missing or from older bytes (staleImports), or whose post-import
   * script changed since.
   */
  readonly assets?: readonly string[]
  /** The post-import scripts changed since the cache's import, whose sources are among assets. */
  readonly postImportScripts?: readonly string[]
  /** Classes and assets the scan still finds out of step after the import; the run goes ahead. */
  readonly unresolved?: readonly string[]
}

// How many of a list's names a message spells out.
const namesInMessage = 5

/** The first few names of a list, for a message. */
export function firstNames(names: readonly string[]): string {
  return `${names.slice(0, namesInMessage).join(', ')}${names.length > namesInMessage ? ', ...' : ''}`
}

/**
 * Fails STALE_CLASS_CACHE or STALE_IMPORTS for a stale cache an open editor owns, having first
 * handed any changed post-import script's sources to its next rescan (handScriptChangesToEditor).
 */
function refuseEditorOwnedCache(ctx: Context, drift: ImportDrift): never {
  const { classDrift, classes, scripts, assets } = drift
  handScriptChangesToEditor(ctx.ws, scripts)
  if (classes.length > 0)
    throw new ToolError(
      'STALE_CLASS_CACHE',
      `The class cache is stale for ${classes.join(', ')}, and the open editor owns it. Run godot-dev editor refresh, then retry.`,
      classDrift,
      { retryable: true },
    )
  const byScript =
    scripts.length > 0
      ? `, some through their changed post-import scripts (${firstNames(scripts.map(({ script }) => script))})`
      : ''
  throw new ToolError(
    'STALE_IMPORTS',
    `${assets.length} assets changed since their import (${firstNames(assets)})${byScript}, and the open editor owns the import cache. Run godot-dev editor refresh, then retry.`,
    { assets, ...(scripts.length > 0 ? { postImportScripts: scripts } : {}) },
    { retryable: true },
  )
}

/**
 * Makes sure Godot's import cache matches the checkout before an engine run loads it, by a text
 * scan with no engine start: the global class cache must hold every first-party `class_name` (a new
 * class a merge brought otherwise fails each script naming it with `Identifier "X" not declared`),
 * each asset's import must match its current source bytes and settings, and each post-import script
 * must match the one its sources were imported with. A stale cache is imported under the caller's
 * lease. With an editor open on the checkout, the editor owns the cache and this fails
 * (refuseEditorOwnedCache). Returns null for a current cache.
 */
export async function ensureImportCache(ctx: Context): Promise<ImportCacheReport | null> {
  requireSetup(ctx.ws)
  const drift = importCacheDrift(ctx.ws)
  const { classes, scripts, assets } = drift
  if (classes.length === 0 && assets.length === 0) return null
  if (editorPids(ctx.ws).length > 0) refuseEditorOwnedCache(ctx, drift)
  await importProject(ctx, assets)
  const after = importCacheDrift(ctx.ws)
  const left = [...after.classes, ...after.assets]
  return {
    imported: true,
    ...(classes.length > 0 ? { classes } : {}),
    ...(assets.length > 0 ? { assets } : {}),
    ...(scripts.length > 0 ? { postImportScripts: scripts.map(({ script }) => script) } : {}),
    ...(left.length > 0 ? { unresolved: left } : {}),
  }
}

/** What a cache this run imported was stale for: its classes and assets. */
export function describeStale(report: ImportCacheReport): string {
  return [
    ...(report.classes ? [`classes ${report.classes.join(', ')}`] : []),
    ...(report.assets ? [`assets ${firstNames(report.assets)}`] : []),
  ].join('; ')
}

/** A sentence for an error message about a cache this run imported, or nothing. */
export function importCacheNote(report: ImportCacheReport | null): string {
  if (!report) return ''
  const left = report.unresolved ? ` It left ${firstNames(report.unresolved)} stale.` : ''
  return ` The import cache was stale (${describeStale(report)}) and was imported first.${left}`
}
