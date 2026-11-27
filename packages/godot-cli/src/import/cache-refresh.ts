import { ToolError } from 'dev-runtime'

import { editorPids } from '../core/editors.ts'
import type { Context } from '../core/operations.ts'
import { refreshOrRestartEditor } from '../editor/editor.ts'
import { ensureImportCache, type ImportCacheReport } from '../engine/godot.ts'
import { describeDrift, driftNames } from './class-cache.ts'
import { firstNames } from './editor-owned.ts'
import { reimportInEditor, type EditorReimport } from './editor-reimport.ts'
import { importCacheDrift, staleImports, withScriptSources, type ImportDrift } from './state.ts'

/** What an open editor's rescan brought up to date: the classes and the assets it was stale for. */
export interface EditorRescanReport {
  readonly classes?: readonly string[]
  readonly assets?: readonly string[]
  /** The post-import scripts changed since the cache's import, whose sources are among assets. */
  readonly postImportScripts?: readonly string[]
  /** The rescan alone left the class cache stale, so the editor was restarted. */
  readonly restarted?: true
}

/**
 * Has the open editor rescan (refreshOrRestartEditor), and reports whether it was restarted; a
 * failed rescan of a drifted class cache fails STALE_CLASS_CACHE, naming its classes.
 */
async function rescan(
  ctx: Context,
  drift: ImportDrift['classDrift'],
  classWaitMs: number,
): Promise<boolean> {
  try {
    return Boolean((await refreshOrRestartEditor(ctx, [], classWaitMs)).restarted)
  } catch (error) {
    if (!drift) throw error
    throw new ToolError(
      'STALE_CLASS_CACHE',
      `The open editor's class cache ${describeDrift(drift)}, and its rescan failed (${error instanceof Error ? error.message : String(error)}), so the engine steps were skipped: each would fail on those classes. Run godot-dev editor refresh (godot-dev editor restart when the cache still lists deleted classes), then rerun the gate (or commit again).`,
      { classes: driftNames(drift), drift },
      { retryable: true },
    )
  }
}

/**
 * Fails STALE_IMPORTS, naming them, when assets are still stale after the editor's rescan and
 * reimport, a pending post-import script's sources among them, with that script's fix.
 */
function requireImported(ctx: Context, reimport: EditorReimport): void {
  const left = withScriptSources(staleImports(ctx.ws), reimport.pending)
  if (left.length === 0) return
  const scripts = reimport.pending.map(({ script }) => script)
  throw new ToolError(
    'STALE_IMPORTS',
    `${left.length} assets are still stale after the open editor's rescan (${firstNames(left)}), so the engine steps were skipped: each would fail to load them. ${reimport.next === undefined ? '' : `${reimport.next} `}Read the editor's import errors, fix them, then run godot-dev editor refresh and rerun the gate (or commit again).`,
    { assets: left, ...(scripts.length > 0 ? { postImportScripts: scripts } : {}) },
    { retryable: true },
  )
}

/**
 * With an editor open the gate's import step is skipped, since the editor owns the import cache; a
 * class or an asset that git brought in (a merge, a rebase) stays out of that cache until the
 * editor rescans, and every engine step then fails on it ("Could not find type X", "Cannot open
 * file"). This has the editor rescan first, then reimport any changed post-import script's sources
 * (reimportInEditor), which a rescan alone never reimports. It returns null when the cache is
 * current or no editor is open (the import step rebuilds the cache then), and throws
 * STALE_CLASS_CACHE or STALE_IMPORTS, naming what is stale, if the rescan leaves it so.
 */
export async function refreshStaleImports(
  ctx: Context,
  classWaitMs = 60_000,
): Promise<EditorRescanReport | null> {
  if (editorPids(ctx.ws).length === 0) return null
  const { classDrift, classes, scripts, assets } = importCacheDrift(ctx.ws)
  if (classes.length === 0 && assets.length === 0) return null
  const restarted = await rescan(ctx, classDrift, classWaitMs)
  const reimport = await reimportInEditor(ctx, scripts)
  if (assets.length > 0) requireImported(ctx, reimport)
  return {
    ...(classes.length > 0 ? { classes } : {}),
    ...(assets.length > 0 ? { assets } : {}),
    ...(scripts.length > 0 ? { postImportScripts: scripts.map(({ script }) => script) } : {}),
    ...(restarted ? { restarted: true as const } : {}),
  }
}

/**
 * Brings the import cache up to date before Godot plays the checkout itself, as the gate's
 * import_cache and import steps do: an open editor rescans (refreshStaleImports), otherwise a stale
 * cache is imported headless (ensureImportCache). Returns what it did, or null when it was
 * current.
 */
export async function currentImportCache(
  ctx: Context,
): Promise<EditorRescanReport | ImportCacheReport | null> {
  return (await refreshStaleImports(ctx)) ?? (await ensureImportCache(ctx))
}
