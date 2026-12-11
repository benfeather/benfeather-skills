// How an editor opens: the main checkout's on the desktop, a worktree's offscreen beside the rest,
// each admitted as one drawn engine whose grants its process holds until it exits.
import { config } from '../core/config.ts'
import { present } from '../core/narrow.ts'
import type { Context } from '../core/operations.ts'
import { ignoreGenerated } from '../engine/godot.ts'
import { requireSetup } from '../setup/state.ts'
import { editorEnvironment } from './display.ts'
import { portArguments, withEditorPorts, type EditorPorts } from './ports.ts'
import type { ManagedProcess } from './processes.ts'
import { seedDocCache } from './seed-doc-cache.ts'
import { admitStarted } from './started-engines.ts'

/** The managed process name godot-cli's editor launcher runs under. */
const editorName = 'editor'

/**
 * Starts the checkout's editor: the main checkout's on the desktop (or the display a closed editor
 * used), a worktree's on its private display with ports reserved for it (withEditorPorts), beside
 * every other editor. It is admitted first, so a wait for the machine's engines holds no port
 * reservation: one drawn engine that waits its turn, an engine slot and its whole engine.memoryGB
 * claimed, held by the editor until it exits. It runs under no memory cap: a cap's kill would lose
 * the person's unsaved work.
 *
 * @param ctx - The operation's context.
 * @param display - The display.
 * @returns What it gives.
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
  const env = await editorEnvironment(ctx, display)
  const executable = ctx.env['GODOT'] ?? config(ctx.ws).engine.executable
  const command = (args: readonly string[]) => [
    executable,
    '--editor',
    '--path',
    ctx.ws.root,
    ...args,
  ]
  const run = {
    operation: editorName,
    copies: 1,
    env,
    command: { wrapper: true },
  } as const
  return admitStarted(ctx, run, async (start) => {
    if (!ctx.ws.isWorktree) return start(command([])).process
    const started = await withEditorPorts(
      ctx,
      (ports) => start(command(['--display-driver', 'x11', ...portArguments(ports)])).process,
    )
    return { ...started, display: present(env['DISPLAY'], 'the private display') }
  })
}
