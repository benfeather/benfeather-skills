import { ToolError } from '@benfeather-skills/engine-runtime'

import { config } from '../core/config.ts'
import { displayOf, editorPids } from '../core/editors.ts'
import type { Context } from '../core/operations.ts'
import {
  classCacheDrift,
  declaredClasses,
  describeDrift,
  driftNames,
  onlyRemoved,
} from '../import/class-cache.ts'
import { godotCall } from '../mcp/mcp.ts'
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

/**
 * Has the open editor rescan after files changed on disk, then waits for its class cache.
 * @param ctx - The operation's context.
 * @param paths - The paths.
 * @param classWaitMs - The class wait ms.
 * @returns What it gives.
 */
export async function refreshEditor(
  ctx: Context,
  paths: readonly string[],
  classWaitMs: number,
): Promise<{ calls: string[]; paths: readonly string[] | 'all'; classes: number }> {
  if (editorPids(ctx.ws).length === 0)
    throw new ToolError(
      'EDITOR_NOT_RUNNING',
      'No editor has this checkout open; run godot-cli import instead.',
    )
  const calls = [
    { name: 'extensions_refresh', arguments: {} },
    {
      name: 'editor_refresh',
      arguments:
        paths.length > 0
          ? { file_paths: paths.map((p) => (p.startsWith('res://') ? p : `res://${p}`)) }
          : {},
    },
    { name: 'editor_wait_for_idle', arguments: { timeout_ms: 30_000 } },
  ]
  try {
    await godotCall(ctx, calls)
  } catch (error) {
    // The server registers extensions_refresh only once its startup handshake with the editor
    // succeeds; without it the other calls still reread the files, and the class cache wait checks.
    if (!(error instanceof ToolError && error.message.includes('extensions_refresh'))) throw error
    calls.shift()
    await godotCall(ctx, calls)
  }
  await waitForClassCache(ctx, classWaitMs, 'Refresh again.')
  return {
    calls: calls.map((c) => c.name),
    paths: paths.length > 0 ? paths : 'all',
    classes: declaredClasses(ctx.ws).size,
  }
}

/**
 * Waits until the editor's class cache is current, or fails CLASS_CACHE_INCOMPLETE saying how.
 * @param ctx - The operation's context.
 * @param classWaitMs - The class wait ms.
 * @param next - The next.
 */
async function waitForClassCache(ctx: Context, classWaitMs: number, next: string): Promise<void> {
  const deadline = Date.now() + classWaitMs
  let drift = classCacheDrift(ctx.ws)
  while (drift && Date.now() < deadline) {
    ctx.signal.throwIfAborted()
    // oxlint-disable-next-line eslint/no-await-in-loop -- a poll: each look follows the last
    await Bun.sleep(250)
    drift = classCacheDrift(ctx.ws)
  }
  if (drift)
    throw new ToolError(
      'CLASS_CACHE_INCOMPLETE',
      `The editor's class cache ${describeDrift(drift)}; the gate's types step fails until it is current. ${onlyRemoved(drift) ? 'A rescan never drops a deleted class: run godot-cli editor restart.' : next}`,
      {
        stale: driftNames(drift),
        drift,
        cache: '.godot/global_script_class_cache.cfg',
      },
      { retryable: true },
    )
}

/**
 * Has the open editor rescan everything, as refreshEditor does; when that leaves only classes whose scripts
 * are gone, which a rescan never drops, restarts the editor and waits for its cache again.
 * @param ctx - The operation's context.
 * @param classWaitMs - The class wait ms.
 * @returns What it gives.
 */
export async function refreshOrRestartEditor(
  ctx: Context,
  classWaitMs: number,
): Promise<Awaited<ReturnType<typeof refreshEditor>> & { restarted?: unknown }> {
  try {
    return await refreshEditor(ctx, [], classWaitMs)
  } catch (error) {
    const drift = classCacheDrift(ctx.ws)
    if (!(error instanceof ToolError && error.code === 'CLASS_CACHE_INCOMPLETE')) throw error
    if (!drift || !onlyRemoved(drift)) throw error
    const restarted = await editorRestart(ctx, { timeout: 180, grace: 10 })
    await waitForClassCache(ctx, classWaitMs, 'Even a restart left it so; read the editor log.')
    return {
      calls: ['extensions_refresh', 'editor_refresh', 'editor_wait_for_idle', 'editor restart'],
      paths: 'all',
      classes: declaredClasses(ctx.ws).size,
      restarted,
    }
  }
}
