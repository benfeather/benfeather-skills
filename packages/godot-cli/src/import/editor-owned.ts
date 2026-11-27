// With an editor open on the checkout, the editor owns its import cache: godot-dev edits none of its
// import files, an import reports what godot-dev tracks beyond Godot's own check as pending, and a
// run refuses a stale cache, naming the fix, since importing headless beside the editor would race
// it.
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { files, ToolError, type Workspace } from 'dev-runtime'

import { editorPids } from '../core/editors.ts'
import type { Context } from '../core/operations.ts'
import { destinations } from './import-output.ts'
import {
  changedPostImportScripts,
  editorPostImportFix,
  pendingReport,
  type ScriptChange,
} from './post-import-scripts.ts'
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
 * The import with an editor open: it reports each changed post-import script as pending, its hash
 * unrecorded, with the fix (editorPostImportFix), and fails EDITOR_IMPORT_PENDING for assets the
 * editor hasn't imported yet. Null when no editor is open.
 *
 * @param ctx - The import's context.
 */
export function importInEditor(ctx: Context): object | null {
  if (editorPids(ctx.ws).length === 0) return null
  const pending = changedPostImportScripts(ctx.ws)
  assertEditorImports(ctx)
  return {
    skipped: true,
    reason: 'The open editor owns the import cache.',
    ...pendingReport(pending, editorPostImportFix),
  }
}

// How many of a list's names a message spells out.
const namesInMessage = 5

/** The first few names of a list, for a message. */
export function firstNames(names: readonly string[]): string {
  return `${names.slice(0, namesInMessage).join(', ')}${names.length > namesInMessage ? ', ...' : ''}`
}

/**
 * The sentence naming changed post-import scripts and their fix (editorPostImportFix), or nothing
 * when none changed.
 */
export function scriptsFix(scripts: readonly ScriptChange[]): string {
  if (scripts.length === 0) return ''
  return `Some are stale through their changed post-import scripts (${firstNames(scripts.map(({ script }) => script))}). ${editorPostImportFix} `
}

/**
 * With an editor open, fails STALE_CLASS_CACHE or STALE_IMPORTS for the stale cache it owns, naming
 * the fix: an editor refresh, and for a changed post-import script, scriptsFix's. Returns when no
 * editor is open.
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
  throw new ToolError(
    'STALE_IMPORTS',
    `${assets.length} assets changed since their import (${firstNames(assets)}), and the open editor owns the import cache. ${scriptsFix(scripts)}Run godot-dev editor refresh, then retry.`,
    { assets, ...(scripts.length > 0 ? { postImportScripts: scripts } : {}) },
    { retryable: true },
  )
}
