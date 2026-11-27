// With an editor open on the checkout, the editor owns its import cache: an import has the editor
// reimport what godot-dev tracks beyond Godot's own check, and a run refuses a stale cache, naming
// the fix, since importing headless beside the editor would race it.
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { files, ToolError, type Workspace } from 'dev-runtime'

import { editorPids } from '../core/editors.ts'
import type { Context } from '../core/operations.ts'
import { reimportInEditor } from './editor-reimport.ts'
import { destinations } from './import-output.ts'
import { changedPostImportScripts, pendingReport } from './post-import-scripts.ts'
import type { ImportDrift } from './state.ts'

/** Fails EDITOR_IMPORT_PENDING, naming them, for .import files whose imported files are missing. */
function assertEditorImports(ctx: Context): void {
  const missing = files(ctx.ws)
    .filter((path) => path.endsWith('.import'))
    .filter((path) =>
      destinations(readFileSync(join(ctx.ws.root, path), 'utf8')).some(
        (dest) => !existsSync(join(ctx.ws.root, dest)),
      ),
    )
  if (missing.length > 0)
    throw new ToolError(
      'EDITOR_IMPORT_PENDING',
      'The open editor must import these assets.',
      missing,
      { retryable: true },
    )
}

/**
 * The import with an editor open: it has the editor reimport each changed post-import script's
 * sources (reimportInEditor), reporting those it left pending with the fix, and fails
 * EDITOR_IMPORT_PENDING for assets the editor hasn't imported yet. Null when no editor is open.
 *
 * @param ctx - The import's context.
 */
export async function importInEditor(ctx: Context): Promise<object | null> {
  if (editorPids(ctx.ws).length === 0) return null
  const { committed, pending, next } = await reimportInEditor(ctx, changedPostImportScripts(ctx.ws))
  assertEditorImports(ctx)
  return {
    skipped: true,
    reason: 'The open editor owns the import cache.',
    ...(committed.length > 0 ? { postImportScripts: committed } : {}),
    ...pendingReport(pending, next ?? ''),
  }
}

// How many of a list's names a message spells out.
const namesInMessage = 5

/** The first few names of a list, for a message. */
export function firstNames(names: readonly string[]): string {
  return `${names.slice(0, namesInMessage).join(', ')}${names.length > namesInMessage ? ', ...' : ''}`
}

/**
 * With an editor open, fails STALE_CLASS_CACHE or STALE_IMPORTS for the stale cache it owns, naming
 * the fix: an editor refresh, and godot-dev import for a changed post-import script's sources.
 * Returns when no editor is open.
 */
export function refuseEditorOwnedCache(ws: Workspace, drift: ImportDrift): void {
  if (editorPids(ws).length === 0) return
  const { classDrift, classes, scripts, assets } = drift
  if (classes.length > 0)
    throw new ToolError(
      'STALE_CLASS_CACHE',
      `The class cache is stale for ${classes.join(', ')}, and the open editor owns it. Run godot-dev editor refresh, then retry.`,
      classDrift,
      { retryable: true },
    )
  const byScript =
    scripts.length > 0
      ? `, some through their changed post-import scripts (${firstNames(scripts.map(({ script }) => script))}), whose sources godot-dev import has the editor reimport through godot-dev's toolkit extension`
      : ''
  throw new ToolError(
    'STALE_IMPORTS',
    `${assets.length} assets changed since their import (${firstNames(assets)})${byScript}, and the open editor owns the import cache. Run ${scripts.length > 0 ? 'godot-dev import, then ' : ''}godot-dev editor refresh, then retry.`,
    { assets, ...(scripts.length > 0 ? { postImportScripts: scripts } : {}) },
    { retryable: true },
  )
}
