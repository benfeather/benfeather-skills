// Having the open editor reread files changed on disk, and waiting for it to write a class cache that
// matches the scripts.
import { basename, dirname, join } from 'node:path'

import { changeOf, nextLook, ToolError, type Workspace } from '@benfeather-skills/engine-runtime'

import { changeSet } from '../change/change-set.ts'
import { editorPids } from '../core/editors.ts'
import type { Context } from '../core/operations.ts'
import {
  classCacheDrift,
  classCachePath,
  declaredClasses,
  describeDrift,
  driftNames,
  onlyRemoved,
} from '../import/class-cache.ts'
import { godotCall } from '../mcp/mcp.ts'
import { editorRestart } from './editor.ts'

/**
 * The files the working tree changes from a Git revision itself (no merge base), untracked ones
 * included; none without one.
 * @param ws - The checkout.
 * @param ref - The git reference.
 * @returns The files the working tree changes from a Git revision itself.
 */
export function changedSince(ws: Workspace, ref: string | undefined): readonly string[] {
  return ref === undefined || ref === ''
    ? []
    : changeSet(ws, { kind: 'between', from: ref, to: 'worktree' }).paths.map(
        (change) => change.path,
      )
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
export async function waitForClassCache(
  ctx: Context,
  classWaitMs: number,
  next: string,
): Promise<void> {
  const deadline = Date.now() + classWaitMs
  let drift = classCacheDrift(ctx.ws)
  const cache = join(ctx.ws.root, classCachePath)
  using looks = nextLook({
    slowestMs: 250,
    watched: [changeOf(dirname(cache), basename(cache))],
    signal: ctx.signal,
  })
  while (drift && Date.now() < deadline) {
    ctx.signal.throwIfAborted()
    // oxlint-disable-next-line eslint/no-await-in-loop -- a poll: each look follows the last
    await looks.again(deadline - Date.now())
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
