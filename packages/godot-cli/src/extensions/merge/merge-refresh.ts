// A merge's refresh once its pull lands: the open editor rereads the merged files, or the project
// imports them, by the merged toolkit when the merge changed it.

import { ToolError } from 'dev-runtime'

import { editorPids } from '../../core/editors.ts'
import type { Context } from '../../core/operations.ts'
import { refreshOrRestartEditor } from '../../editor/editor.ts'
import { importProject } from '../../engine/godot.ts'
import { freshResult } from '../../mcp/fresh.ts'
import type { MergeRefresh } from './merge-target.ts'

/** Whether a merge changed the code or profile this process loaded. */
const changesToolkit = (changed: readonly string[]) =>
  changed.some((path) =>
    /^(?:tools\/|asset_tools\/repo\/|godot-dev\.json$|package\.json$)/u.test(path),
  )

/** The refresh run by the merged toolkit, in a fresh process that takes over this one's lease. */
async function freshRefresh(
  ctx: Context,
  changed: readonly string[],
  classWaitMs: number,
): Promise<MergeRefresh> {
  const editor = editorPids(ctx.ws).length > 0
  const result = await freshResult(
    ctx.ws,
    editor ? 'editor refresh' : 'import',
    editor ? { paths: changed, classWait: classWaitMs / 1000 } : {},
    { signal: ctx.signal, env: ctx.env },
  )
  if (result.error !== null)
    return { failed: { code: result.error.code, message: result.error.message } }
  return editor ? { editor: result.data } : { import: result.data }
}

/** Has the editor reread the merged files, or the project import them. */
export async function refreshAfterMerge(
  ctx: Context,
  changed: readonly string[],
  classWaitMs: number,
): Promise<MergeRefresh> {
  // A merge that brings new tools or a new profile key refreshes with them, not with this process.
  if (changesToolkit(changed)) return freshRefresh(ctx, changed, classWaitMs)
  // Either failure leaves the merge to the gate, which names any class or import still missing.
  try {
    return editorPids(ctx.ws).length > 0
      ? { editor: await refreshOrRestartEditor(ctx, [...changed], classWaitMs) }
      : { import: await importProject(ctx) }
  } catch (error) {
    return {
      failed:
        error instanceof ToolError ? { code: error.code, message: error.message } : String(error),
    }
  }
}
