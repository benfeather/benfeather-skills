// With an editor open, the editor owns the import cache, and godot-dev never edits its
// .godot/imported/ or .import files: its own scan and import would race any such edit. The editor
// reimports a changed post-import script's sources itself, through godot-dev's toolkit extension.
import { ToolError } from 'dev-runtime'

import type { Context } from '../core/operations.ts'
import { requireEditorExtension } from '../mcp-extension/require-editor-extension.ts'
import { godotCall } from '../mcp/mcp.ts'
import { commitPostImportScripts, type ScriptChange } from './post-import-scripts.ts'

/** The extension's command godot_dev_editor.reimport, its dot made an underscore. */
const reimportTool = 'godot_dev_editor_reimport'

/** What the open editor's reimport recorded, and what it left pending with the fix. */
export type EditorReimport = {
  /** The scripts whose planned hashes were recorded, their sources all reimported. */
  readonly committed: readonly string[]
  /** The scripts still pending, a source of each not reimported, or reimported invalid. */
  readonly pending: readonly ScriptChange[]
  /** Why they are pending, and the fix; present only with pending scripts. */
  readonly next?: string
}

/** Why the editor didn't reimport, and the fix, from the error that stopped it. */
function unreimported(error: unknown): string {
  const said = error instanceof Error ? error.message : String(error)
  if (error instanceof ToolError && /^(?:SETUP_REQUIRED|EXTENSION_)/u.test(error.code))
    return `The open editor can't reimport them without godot-dev's toolkit extension: ${said}`
  return `The open editor didn't reimport them (${said}). Run godot-dev import again once it answers, or close it and run godot-dev import.`
}

/**
 * Has the open editor rescan, then reimport each source of the changed post-import scripts once its
 * filesystem is neither scanning nor importing (the extension's godot_dev_editor.reimport), and
 * records each script's planned hash whose sources all hold valid output after it
 * (commitPostImportScripts). With the extension missing or the editor not answering, it records
 * nothing and changes no file.
 *
 * @param ctx - The operation's context, whose checkout the editor has open.
 * @param scripts - The changed scripts, with their hashes as planned (changedPostImportScripts).
 * @returns The scripts recorded and those left pending, with the fix for them.
 */
export async function reimportInEditor(
  ctx: Context,
  scripts: readonly ScriptChange[],
): Promise<EditorReimport> {
  if (scripts.length === 0) return { committed: [], pending: [] }
  const files = [...new Set(scripts.flatMap(({ sources }) => sources))].map((s) => `res://${s}`)
  const reimport = { name: reimportTool, arguments: { files } }
  try {
    await requireEditorExtension(ctx, [reimport])
    // The rescan reloads the scripts and helpers changed on disk, which the reimport then runs.
    await godotCall(ctx, [
      { name: 'editor_refresh', arguments: {} },
      { name: 'editor_wait_for_idle', arguments: { timeout_ms: 30_000 } },
      reimport,
    ])
  } catch (error) {
    return { committed: [], pending: scripts, next: unreimported(error) }
  }
  const { committed, pending } = commitPostImportScripts(ctx.ws, scripts)
  if (pending.length === 0) return { committed, pending }
  const names = pending.map(({ script }) => script).join(', ')
  return {
    committed,
    pending,
    next: `The open editor reimported their sources, but those of ${names} have no valid import (Godot marked them valid=false, or their output is missing): read the editor's import errors, fix the script, then run godot-dev import again.`,
  }
}
