// How an editor opens: the main checkout's on the desktop, a worktree's offscreen beside the rest.
import { copyFileSync, existsSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { config } from '../core/config.ts'
import { desktopEnvironment } from '../core/environment.ts'
import type { Context } from '../core/operations.ts'
import { requireSetup } from '../core/setup-state.ts'
import { privateDisplay } from './editor-display.ts'
import { portArguments, withEditorPorts, type EditorPorts } from './editor-ports.ts'
import { ignoreGenerated } from './godot.ts'
import { startProcess, type ManagedProcess } from './processes.ts'

export type { EditorPorts } from './editor-ports.ts'

/** The environment an editor opens with, without the variables it must not inherit. */
async function environment(
  ctx: Context,
  display: Readonly<Record<string, string>>,
): Promise<Record<string, string>> {
  const merged: Record<string, string | undefined> = ctx.ws.isWorktree
    ? { ...ctx.env, ...(await privateDisplay(ctx)) }
    : { ...desktopEnvironment(), ...ctx.env, ...display }
  delete merged['GODOT_MCP_RUNTIME']
  return Object.fromEntries(
    Object.entries(merged).filter((entry): entry is [string, string] => entry[1] !== undefined),
  )
}

const docCache = '.godot/editor/editor_script_doc_cache.res'

/**
 * Gives a worktree that has none the main checkout's script documentation cache, which an editor
 * writes as it quits: without one, the editor rebuilds every script's docs on a thread as it opens,
 * and a rescan then (the extensions_refresh every MCP server sends on connecting) crashes it.
 */
function seedDocCache(ctx: Context): void {
  const own = join(ctx.ws.root, docCache)
  const main = join(ctx.ws.mainRoot, docCache)
  if (!ctx.ws.isWorktree || existsSync(own) || !existsSync(main)) return
  mkdirSync(dirname(own), { recursive: true })
  copyFileSync(main, own)
}

/**
 * Starts the checkout's editor: the main checkout's on the desktop (or the display a closed editor
 * used), a worktree's on its private display with ports reserved for it (withEditorPorts), beside
 * every other editor.
 */
export async function startEditor(
  ctx: Context,
  display: Readonly<Record<string, string>>,
): Promise<ManagedProcess & { ports?: EditorPorts; display?: string }> {
  // An editor imports as it opens, so one on LFS pointers invalidates their .import files.
  requireSetup(ctx.ws, { importing: true })
  ignoreGenerated(ctx)
  seedDocCache(ctx)
  const env = await environment(ctx, display)
  const executable = ctx.env['GODOT'] ?? config(ctx.ws).engine.executable
  const start = (args: readonly string[]) =>
    startProcess(ctx, 'editor', [executable, '--editor', '--path', ctx.ws.root, ...args], env)
  if (!ctx.ws.isWorktree) return start([])
  const started = await withEditorPorts(ctx, (ports) =>
    start(['--display-driver', 'x11', ...portArguments(ports)]),
  )
  return { ...started, display: env['DISPLAY'] ?? '' }
}
