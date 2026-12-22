import { ToolError } from '@benfeather-skills/engine-runtime'

import { editorPids } from '../core/editors.ts'
import type { Context } from '../core/operations.ts'
import { refreshOrRestartEditor } from '../editor/refresh.ts'
import { ensureImportCache, type ImportCacheReport } from '../engine/godot.ts'
import { describeDrift, driftNames } from './class-cache.ts'
import { firstNames, refuseStalePostImportScripts } from './editor-owned.ts'
import { changedPostImportScripts } from './post-import-scripts.ts'
import { importCacheDrift, staleImports, withScriptSources, type ImportDrift } from './state.ts'
import { errorMessage } from '../core/error-message.ts'

/** What an open editor's rescan brought up to date: the classes and the assets it was stale for. */
export interface EditorRescanReport {
  readonly classes?: readonly string[]
  readonly assets?: readonly string[]
  /** The rescan alone left the class cache stale, so the editor was restarted. */
  readonly restarted?: true
}

/**
 * Has the open editor rescan (refreshOrRestartEditor), and reports whether it was restarted; a
 * failed rescan of a drifted class cache fails STALE_CLASS_CACHE, naming its classes.
 * @param ctx - The operation's context.
 * @param drift - The drift.
 * @param classWaitMs - The class wait ms.
 * @returns Whether it does.
 */
async function rescan(
  ctx: Context,
  drift: ImportDrift['classDrift'],
  classWaitMs: number,
): Promise<boolean> {
  try {
    return Boolean((await refreshOrRestartEditor(ctx, classWaitMs)).restarted)
  } catch (error) {
    if (!drift) throw error
    throw new ToolError(
      'STALE_CLASS_CACHE',
      `The open editor's class cache ${describeDrift(drift)}, and its rescan failed (${errorMessage(error)}), so the engine steps were skipped: each would fail on those classes. Run godot-cli editor refresh (godot-cli editor restart when the cache still lists deleted classes), then rerun the gate (or commit again).`,
      { classes: driftNames(drift), drift },
      { retryable: true },
    )
  }
}

/**
 * Fails STALE_IMPORTS, naming them, when assets are still stale after the editor's rescan, a
 * changed post-import script's sources among them, which a rescan never reimports, with that
 * script's fix.
 * @param ctx - The operation's context.
 */
function requireImported(ctx: Context): void {
  const scripts = changedPostImportScripts(ctx.ws)
  const assets = withScriptSources(
    staleImports(ctx.ws, { vouched: ctx.snapshot?.vouched }),
    scripts,
  )
  refuseStalePostImportScripts({ scripts, assets })
  if (assets.length === 0) return
  throw new ToolError(
    'STALE_IMPORTS',
    `${assets.length} assets are still stale after the open editor's rescan (${firstNames(assets)}), so the engine steps were skipped: each would fail to load them, or load an old import. Read the editor's import errors, fix them, then run godot-cli editor refresh and rerun the gate (or commit again).`,
    { assets },
    { retryable: true },
  )
}

/**
 * With an editor open the gate's import step is skipped, since the editor owns the import cache; a
 * class or an asset that git brought in (a merge, a rebase) stays out of that cache until the
 * editor rescans, and every engine step then fails on it ("Could not find type X", "Cannot open
 * file"). This has the editor rescan first. It returns null when the cache is current or no editor
 * is open (the import step rebuilds the cache then), and throws STALE_CLASS_CACHE or STALE_IMPORTS,
 * naming what is stale. A changed post-import script fails STALE_IMPORTS before the rescan.
 * @param ctx - The operation's context.
 * @param classWaitMs - The class wait ms.
 * @returns The editor rescan report, or none.
 */
export async function refreshStaleImports(
  ctx: Context,
  classWaitMs = 60_000,
): Promise<EditorRescanReport | null> {
  if (editorPids(ctx.ws).length === 0) return null
  const drift = importCacheDrift(ctx.ws, ctx.snapshot?.vouched)
  refuseStalePostImportScripts(drift)
  const { classDrift, classes, assets } = drift
  if (classes.length === 0 && assets.length === 0) return null
  const restarted = await rescan(ctx, classDrift, classWaitMs)
  requireImported(ctx)
  return {
    ...(classes.length > 0 ? { classes } : {}),
    ...(assets.length > 0 ? { assets } : {}),
    ...(restarted ? { restarted: true as const } : {}),
  }
}

/**
 * Brings the import cache up to date before Godot plays the checkout itself, as the gate's
 * import_cache and import steps do: an open editor rescans (refreshStaleImports), otherwise a stale
 * cache is imported headless (ensureImportCache). Returns what it did, or null when it was
 * current.
 * @param ctx - The operation's context.
 * @returns What it gives, or none.
 */
export async function currentImportCache(
  ctx: Context,
): Promise<EditorRescanReport | ImportCacheReport | null> {
  return (await refreshStaleImports(ctx)) ?? (await ensureImportCache(ctx))
}
