import { ToolError } from '@benfeather-skills/engine-runtime'

import { config } from '../core/config.ts'
import { displayOf, editorPids } from '../core/editors.ts'
import type { Context } from '../core/operations.ts'
import { startEditor, runsHeadless, type EditorDisplay, type StartedEditor } from './launch.ts'
import { editorProcess, stopProcess } from './processes.ts'
import { editorRenderer, requireGpuDrawing } from './renderer.ts'
import { awaitReady, quitEditors } from './wait.ts'

function assertEditorLane(ctx: Context): void {
  if (config(ctx.ws).editor.mainCheckoutOnly && ctx.ws.isWorktree)
    throw new ToolError(
      'EDITOR_MAIN_CHECKOUT_ONLY',
      'The editor lane belongs to the main checkout.',
      { mainRoot: ctx.ws.mainRoot },
    )
}

/** An editor found open, and what it draws with (editorRenderer). */
export type RunningEditor = { running: true; pids: number[]; renderer: string | null }

function editorStart(ctx: Context, display: EditorDisplay): Promise<StartedEditor | RunningEditor> {
  assertEditorLane(ctx)
  const pids = editorPids(ctx.ws, true)
  if (pids.length === 0) return startEditor(ctx, display)
  const running = { running: true, pids, renderer: editorRenderer(ctx.ws) } as const
  if (display === 'gpu' && editorProcess(ctx.ws)?.render !== 'gpu')
    throw new ToolError(
      'EDITOR_ALREADY_OPEN',
      "This checkout's editor is open and was not started with --render gpu. Close it with godot-cli editor stop (its unsaved changes are lost), then start it again.",
      running,
    )
  return Promise.resolve(running)
}

/** What `openEditor` found: an editor already open, or the one it started and how it answered. */
export type OpenedEditor =
  | RunningEditor
  | {
      started: Pick<StartedEditor, 'pid' | 'log' | 'ports' | 'display'>
      renderer: string | null
      registry: { pid: number; port: number }
      answered: number
    }

/**
 * Opens the editor and returns once it has registered, ended its first scan and answered a call, as
 * start and restart both do; an editor already open is returned as it is.
 * @param ctx - The operation's context.
 * @param closed - The closed.
 * @param display - The display.
 * @param timeoutMs - How long the editor has to be ready, from its start: a wait for the machine's
 *   engines or its GPU spends none of it.
 * @returns The opened editor.
 * @throws ToolError RENDERER_UNAVAILABLE, the editor closed again, when one asked to draw on the
 *   GPU does not.
 */
export async function openEditor(
  ctx: Context,
  closed: readonly number[],
  display: EditorDisplay,
  timeoutMs: number,
): Promise<OpenedEditor> {
  const launched = await editorStart(ctx, display)
  if (!('identity' in launched)) return launched
  const deadline = Date.now() + timeoutMs
  if (display === 'gpu') await requireGpuDrawing(ctx, closed, launched, deadline)
  const { registry, answered } = await awaitReady(ctx, closed, launched, deadline)
  const { pid, log, ports, display: screen } = launched
  return {
    started: { pid, log, ...(ports ? { ports, display: screen } : {}) },
    renderer: editorRenderer(ctx.ws),
    registry,
    answered,
  }
}

/**
 * Where a restart opens the new editor: as the last one was, even one that crashed on the GPU,
 * whose scenes software may not manage; headless; or on its display, which an agent's shell may
 * lack.
 * @param ctx - The operation's context.
 * @param old - The open editor, if any.
 * @returns The display.
 */
function displayToReopen(ctx: Context, old: number | undefined): EditorDisplay {
  if (editorProcess(ctx.ws)?.render === 'gpu') return 'gpu'
  if (old === undefined) return {}
  return runsHeadless(ctx) ? 'headless' : displayOf(old)
}

export async function editorRestart(
  ctx: Context,
  input: Readonly<{ timeout: number; grace: number }>,
): Promise<object> {
  assertEditorLane(ctx)
  const started = Date.now()
  const old = editorPids(ctx.ws, true)
  const display = displayToReopen(ctx, old[0])
  const closed = await quitEditors(ctx, old, input.grace * 1000)
  await stopProcess(ctx, 'editor')
  const opened = await openEditor(ctx, old, display, input.timeout * 1000)
  if ('running' in opened)
    throw new ToolError(
      'EDITOR_STILL_RUNNING',
      'An editor still has this checkout open after closing the ones found.',
      opened,
    )
  return { closed, ...opened, seconds: Math.round((Date.now() - started) / 100) / 10 }
}
