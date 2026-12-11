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

import { helperRoot } from '../core/config.ts'
import { jobOf, type Context } from '../core/operations.ts'
import { firstNames, importInEditor, refuseEditorOwnedCache } from '../import/editor-owned.ts'
import { runImport } from '../import/run.ts'
import { importCacheDrift, recordCacheOrigin } from '../import/state.ts'
import { requireSetup } from '../setup/state.ts'
import { fillPinned, leftOut } from './pinned-project.ts'

export const testErrors = /SCRIPT ERROR|leaked at exit|still in use at exit/u
export const compileErrors =
  /SCRIPT ERROR: (?:Parse|Compile) Error|Failed to load script|(?:Parse|Compile) Error:/u

export function ignoreGenerated(ctx: Context): void {
  const temporary = join(ctx.ws.root, '.tmp')
  if (existsSync(temporary)) writeFileSync(join(temporary, '.gitignore'), '*\n')
  for (const folder of ['.tmp', 'node_modules', 'build', '.direnv', '.fallow']) {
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
  const root = join(jobOf(ctx).directory, name)
  mkdirSync(root, { recursive: true })
  let pinned: boolean
  try {
    pinned = fillPinned(root, { checkout: ctx.ws.root, env: ctx.env }, (message) => {
      process.stderr.write(`godot-cli: warning: ${message}\n`)
    })
  } catch (error) {
    // A refused source leaves no half-filled project behind in the job.
    rmSync(root, { recursive: true, force: true })
    throw error
  }
  const linked = pinned ? [] : readdirSync(ctx.ws.root).filter((entry) => !leftOut(entry))
  for (const entry of linked) symlinkSync(join(ctx.ws.root, entry), join(root, entry))
  symlinkSync(helperRoot, join(root, 'godot_cli_tools'))
  writeFileSync(
    join(root, 'project.godot'),
    isolatedSettings(readFileSync(join(ctx.ws.root, 'project.godot'), 'utf8')),
  )
  if (existsSync(join(ctx.ws.root, '.godot'))) {
    cpSync(join(ctx.ws.root, '.godot'), join(root, '.godot'), {
      recursive: true,
      mode: constants.COPYFILE_FICLONE,
      // staleImports dates each import by its .md5 file, which only a reimport may move on.
      preserveTimestamps: true,
      filter: notEditorLayout,
    })
    recordCacheOrigin(root, ctx.ws.root)
  }
  return root
}

/**
 * Runs the action on a private engine project (see engineProject), removing the project after.
 * @param ctx - The operation's context.
 * @param name - The name.
 * @param action - The action.
 * @returns The t.
 */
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

/**
 * Refreshes the checkout's import cache from a private headless project.
 * @param ctx - The operation's context.
 * @param staleAssets - The stale assets.
 * @returns What it gives.
 */
export async function importProject(
  ctx: Context,
  staleAssets?: readonly string[],
): Promise<object> {
  requireSetup(ctx.ws, { importing: true })
  ignoreGenerated(ctx)
  const inEditor = importInEditor(ctx)
  if (inEditor !== null) return inEditor
  const project = engineProject(ctx, 'import_project')
  try {
    const { attempts, warnings, warningCount, pending, plan, restored } = await runImport(
      ctx,
      project,
      staleAssets,
      notEditorLayout,
    )
    return {
      imported: true,
      ...pending,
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

/**
 * Makes sure Godot's import cache matches the checkout before an engine run loads it, by a text
 * scan with no engine start: the global class cache must hold every first-party `class_name` (a new
 * class a merge brought otherwise fails each script naming it with `Identifier "X" not declared`),
 * each asset's import must match its current source bytes and settings, and each post-import script
 * must match the one its sources were imported with. A stale cache is imported under the caller's
 * lease. With an editor open on the checkout, the editor owns the cache and this fails
 * (refuseEditorOwnedCache). Returns null for a current cache.
 * @param ctx - The operation's context.
 * @returns The import cache report, or none.
 */
export async function ensureImportCache(ctx: Context): Promise<ImportCacheReport | null> {
  requireSetup(ctx.ws)
  const drift = importCacheDrift(ctx.ws, ctx.snapshot?.vouched)
  const { classes, scripts, assets } = drift
  if (classes.length === 0 && assets.length === 0) return null
  refuseEditorOwnedCache(ctx.ws, drift)
  await importProject(ctx, assets)
  const after = importCacheDrift(ctx.ws, ctx.snapshot?.vouched)
  const left = [...after.classes, ...after.assets]
  return {
    imported: true,
    ...(classes.length > 0 ? { classes } : {}),
    ...(assets.length > 0 ? { assets } : {}),
    ...(scripts.length > 0 ? { postImportScripts: scripts.map(({ script }) => script) } : {}),
    ...(left.length > 0 ? { unresolved: left } : {}),
  }
}

/**
 * What a cache this run imported was stale for: its classes and assets.
 * @param report - The report.
 * @returns What a cache this run imported was stale for.
 */
export function describeStale(report: ImportCacheReport): string {
  return [
    ...(report.classes ? [`classes ${report.classes.join(', ')}`] : []),
    ...(report.assets ? [`assets ${firstNames(report.assets)}`] : []),
  ].join('; ')
}

/**
 * A sentence for an error message about a cache this run imported, or nothing.
 * @param report - The report.
 * @returns A sentence for an error message about a cache this run imported, or nothing.
 */
export function importCacheNote(report: ImportCacheReport | null): string {
  if (!report) return ''
  const left = report.unresolved ? ` It left ${firstNames(report.unresolved)} stale.` : ''
  return ` The import cache was stale (${describeStale(report)}) and was imported first.${left}`
}
