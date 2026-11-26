// How an editor opens: the main checkout's on the desktop, a worktree's offscreen beside the rest,
// each admitted as one drawn engine whose grants its process holds until it exits.
import { admit, admittedCommand } from 'dev-runtime'

import { config } from '../core/config.ts'
import { engineCaller } from '../core/engine-admission.ts'
import { engineClaims } from '../core/engine-limits.ts'
import { desktopEnvironment } from '../core/environment.ts'
import type { Context } from '../core/operations.ts'
import { ignoreGenerated } from '../engine/godot.ts'
import { requireSetup } from '../setup/state.ts'
import { privateDisplay } from './display.ts'
import { editorName } from './name.ts'
import { portArguments, withEditorPorts, type EditorPorts } from './ports.ts'
import { startProcess, type ManagedProcess } from './processes.ts'
import { seedDocCache } from './seed-doc-cache.ts'

export type { EditorPorts } from './ports.ts'

/** The environment an editor opens with, without the variables it must not inherit. */
async function environment(
  ctx: Context,
  display: Readonly<Record<string, string>>,
): Promise<Record<string, string>> {
  const merged: Record<string, string | undefined> = ctx.ws.isWorktree
    ? { ...ctx.env, ...(await privateDisplay(ctx)) }
    : { ...(await desktopEnvironment()), ...ctx.env, ...display }
  delete merged['GODOT_MCP_RUNTIME']
  return Object.fromEntries(
    Object.entries(merged).filter((entry): entry is [string, string] => entry[1] !== undefined),
  )
}

/** Starts the editor's command under its admission, as a managed process. */
type EditorStart = (command: readonly string[]) => ManagedProcess

/**
 * Runs `launch` admitted as the editor: one drawn engine that waits its turn, an engine slot and
 * its whole engine.memoryGB claimed, held by the process `launch` returns until it exits. `launch`
 * starts it through the given start, under a soft memory scope that slows it at that limit before
 * the kernel would kill it.
 */
function admitEditor<T extends ManagedProcess>(
  ctx: Context,
  env: Readonly<Record<string, string>>,
  launch: (start: EditorStart) => Promise<T>,
): Promise<T> {
  const run = {
    operation: editorName,
    engines: engineClaims(ctx.ws, 1, { claim: 'drawn' }),
    readsImport: false,
    queue: 'wait',
    holder: 'started',
    inside: engineCaller({ ...ctx, env }),
  } as const
  return admit(ctx.ws, run, (held) =>
    launch((command) => {
      const admitted = admittedCommand(held, command, { env, soft: true })
      return startProcess(ctx, editorName, admitted.command, admitted.env)
    }),
  )
}

/**
 * Starts the checkout's editor: the main checkout's on the desktop (or the display a closed editor
 * used), a worktree's on its private display with ports reserved for it (withEditorPorts), beside
 * every other editor. It is admitted first (admitEditor), so a wait for the machine's engines holds
 * no port reservation.
 *
 * @throws ToolError RESOURCE_BUSY when the machine's engine slots or memory stay held past its
 *   wait.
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
  const command = (args: readonly string[]) => [
    executable,
    '--editor',
    '--path',
    ctx.ws.root,
    ...args,
  ]
  return admitEditor(ctx, env, async (start) => {
    if (!ctx.ws.isWorktree) return start(command([]))
    const started = await withEditorPorts(ctx, (ports) =>
      start(command(['--display-driver', 'x11', ...portArguments(ports)])),
    )
    return { ...started, display: env['DISPLAY'] ?? '' }
  })
}
