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

import {
  files,
  git,
  ToolError,
  type Workspace,
  fullOutput,
  requireSuccess,
  type ProcessResult,
} from 'dev-runtime'
import { z } from 'zod'

import { config, helperRoot } from '../core/config.ts'
import { editorPids, engine } from '../core/environment.ts'
import { importCacheDrift, invalidatePrivateImports, staleImports } from '../core/import-state.ts'
import { define, type Context, jobOf } from '../core/operations.ts'
import { emptyImportCache, seedImportCache } from '../core/seed-import-cache.ts'
import { requireSetup } from '../core/setup-state.ts'

// X11's "NO GRAB" (a window taking the mouse with no window manager to focus it, as on a private
// display) is no error of the game's, so it fails nothing.
export const engineErrors =
  /^(?:(?:USER )?(?:SCRIPT |SHADER )?ERROR:(?! NO GRAB\s*$)|.*(?:leaked at exit|still in use at exit))/mu
export const testErrors = /SCRIPT ERROR|leaked at exit|still in use at exit/u
export const compileErrors =
  /SCRIPT ERROR: (?:Parse|Compile) Error|Failed to load script|(?:Parse|Compile) Error:/u
const ephemeral = new Set([
  '.git',
  '.tmp',
  '.godot',
  '.fallow',
  '.direnv',
  'node_modules',
  'build',
  'android',
  'override.cfg',
  'project.godot',
])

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

// Each job gets its own project settings and cache. Source paths retain their res:// names.
// A reflink cache copy is cheap on supporting filesystems and never aliases writable cache files.
export function engineProject(ctx: Context, name = 'project'): string {
  if (!ctx.job) throw new ToolError('INTERNAL_ERROR', 'Engine operations require a job.')
  const root = join(ctx.job.directory, name)
  mkdirSync(root, { recursive: true })
  for (const entry of readdirSync(ctx.ws.root)) {
    if (entry === 'godot_dev_tools')
      throw new ToolError('RESERVED_PATH', 'godot_dev_tools is reserved for engine verification.')
    if (ephemeral.has(entry) || entry.startsWith('.')) continue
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

export function assertEngine(result: ProcessResult, name: string): void {
  requireSuccess(result)
  if (engineErrors.test(fullOutput(result)))
    throw new ToolError('ENGINE_ERROR', `${name} logged an engine error or leak.`, result)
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
      true,
    )
}

/**
 * Puts back, from the index, each tracked .import file an import rewrote to valid=false, as Godot
 * does for a source it fails to import (an LFS pointer, say): Godot skips a source its .import file
 * calls invalid on every later import, so its loads fail until the file is restored. Returns them.
 */
function restoreInvalidImports(ws: Workspace): string[] {
  if (!ws.hasGit) return []
  const invalid = git(ws.root, ['diff', '--name-only', '-z', '--', '*.import'])
    .split('\0')
    .filter((path) => {
      const full = join(ws.root, path)
      return path !== '' && existsSync(full) && /^valid=false$/mu.test(readFileSync(full, 'utf8'))
    })
  if (invalid.length > 0) git(ws.root, ['checkout', '--', ...invalid])
  return invalid
}

const importTimeoutMs = 180_000
const coldImportTimeoutMs = 600_000

/** Retries a private import, putting back sidecars invalidated by unsuccessful attempts. */
async function runImport(
  ctx: Context,
  project: string,
  assets: readonly string[],
  timeoutMs: number,
): Promise<number> {
  let last: ProcessResult | undefined
  for (let attempt = 1; attempt <= 3; attempt++) {
    if (attempt > 1) restoreInvalidImports(ctx.ws)
    invalidatePrivateImports(project, assets)
    last = await engine(ctx.ws, ['--headless', '--editor', '--path', project, '--quit'], {
      env: ctx.env,
      signal: ctx.signal,
      log: jobOf(ctx).log(`import_${attempt}`),
      timeoutMs,
      maxOutput: 1000000,
    })
    if (last.exitCode === 0 && !last.timedOut && !engineErrors.test(last.output)) return attempt
  }
  restoreInvalidImports(ctx.ws)
  throw new ToolError('IMPORT_FAILED', 'Import failed after three attempts.', last)
}

/** Refreshes the checkout's import cache from a private headless project. */
export async function importProject(
  ctx: Context,
  staleAssets?: readonly string[],
): Promise<unknown> {
  requireSetup(ctx.ws, { importing: true })
  ignoreGenerated(ctx)
  if (editorPids(ctx.ws).length > 0) {
    assertEditorImports(ctx)
    return { skipped: true, reason: 'The open editor owns the import cache.' }
  }
  const project = engineProject(ctx, 'import_project')
  try {
    // Godot writes .import files through the private project's links.
    const restored = restoreInvalidImports(ctx.ws).length
    const cold = emptyImportCache(ctx.ws.root)
    const seededFrom = cold ? seedImportCache(ctx.ws, project) : undefined
    const timeoutMs = cold && seededFrom === undefined ? coldImportTimeoutMs : importTimeoutMs
    const assets =
      seededFrom === undefined
        ? (staleAssets ?? staleImports(ctx.ws))
        : staleImports(ctx.ws, project)
    const attempts = await runImport(ctx, project, assets, timeoutMs)
    cpSync(join(project, '.godot'), join(ctx.ws.root, '.godot'), {
      recursive: true,
      mode: constants.COPYFILE_FICLONE,
      preserveTimestamps: true,
      filter: notEditorLayout,
    })
    return {
      imported: true,
      attempts,
      recovered: attempts > 1,
      ...(seededFrom === undefined ? {} : { seededFrom }),
      ...(restored > 0 ? { restoredImports: restored } : {}),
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
  /** The assets whose import was missing or from older bytes (staleImports). */
  readonly assets?: readonly string[]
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
 * Makes sure Godot's import cache matches the checkout before an engine run loads it, by a text
 * scan with no engine start: the global class cache must hold every first-party `class_name` (a new
 * class a merge brought otherwise fails each script naming it with `Identifier "X" not declared`),
 * and each asset's import must match its current source bytes and settings. A stale cache is
 * imported under the caller's lease. With an editor open on the checkout, the editor owns the cache
 * and this fails with STALE_CLASS_CACHE or STALE_IMPORTS. Returns null for a current cache.
 */
export async function ensureImportCache(ctx: Context): Promise<ImportCacheReport | null> {
  requireSetup(ctx.ws)
  const { classDrift: drift, classes, assets } = importCacheDrift(ctx.ws)
  if (classes.length === 0 && assets.length === 0) return null
  if (editorPids(ctx.ws).length > 0) {
    if (classes.length > 0)
      throw new ToolError(
        'STALE_CLASS_CACHE',
        `The class cache is stale for ${classes.join(', ')}, and the open editor owns it. Run godot-dev editor refresh, then retry.`,
        drift,
        true,
      )
    throw new ToolError(
      'STALE_IMPORTS',
      `${assets.length} assets changed since their import (${firstNames(assets)}), and the open editor owns the import cache. Run godot-dev editor refresh, then retry.`,
      { assets },
      true,
    )
  }
  await importProject(ctx, assets)
  const after = importCacheDrift(ctx.ws)
  const left = [...after.classes, ...after.assets]
  return {
    imported: true,
    ...(classes.length > 0 ? { classes } : {}),
    ...(assets.length > 0 ? { assets } : {}),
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

define({
  name: 'import',
  description:
    "Import the project headless into a private copy and bring back its .godot cache; never rewrites project.godot. Use it after adding assets or scripts; with an editor open it only checks that editor imported everything. The headless import takes a slot of the machine's Godot pool, waiting while none is free. It refuses, with SETUP_REQUIRED, a checkout whose LFS files are still pointers (run setup). Godot rewrites the .import file of a source it fails to import to valid=false and skips that source on every later import, so each attempt starts, and a failed import ends, with every tracked .import file so rewritten put back from the index.",
  schema: z.object({}).strict(),
  job: true,
  exclusive: true,
  dev: true,
  handler: (ctx) => importProject(ctx),
})
