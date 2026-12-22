// How an editor opens: the main checkout's on the desktop, a worktree's offscreen beside the rest,
// each admitted as one drawn engine whose grants its process holds until it exits.
import { config } from '../core/config.ts'
import type { Context } from '../core/operations.ts'
import { ignoreGenerated } from '../engine/godot.ts'
import { requireSetup } from '../setup/state.ts'
import {
  closeUnusedDisplay,
  editorEnvironment,
  headlessArgument,
  opensHeadless,
  worktreeDrawing,
  type EditorDisplay,
} from './display.ts'
import { portArguments, withEditorPorts, type EditorPorts } from './ports.ts'
import { editorProcess, type ManagedProcess } from './processes.ts'
import { seedDocCache } from './seed-doc-cache.ts'
import { admitStarted } from './started-engines.ts'

export type { EditorDisplay } from './display.ts'

/** The managed process name godot-cli's editor launcher runs under. */
const editorName = 'editor'

/**
 * Whether the checkout's running editor from startEditor is headless, so its replacement is too.
 * @param ctx - The operation's context.
 * @returns Whether it is headless.
 */
export const runsHeadless = (ctx: Context): boolean => {
  const editor = editorProcess(ctx.ws)
  return editor?.state === 'running' && editor.command.includes(headlessArgument)
}

/** An editor started: its launcher, and a worktree's ports and display. */
export type StartedEditor = ManagedProcess & { ports?: EditorPorts; display?: string }

/**
 * Starts the checkout's editor: the main checkout's on the desktop (or the display a closed editor
 * used, or headless), a worktree's on its private display, or headless on macOS, with ports reserved for it (withEditorPorts), beside
 * every other editor. It is admitted first, so a wait for the machine's engines holds no port
 * reservation: one drawn engine that waits its turn, a slot of the GPU lease when it draws there,
 * an engine slot and its whole engine.memoryGB claimed, held by the editor until it exits. It runs
 * under no memory cap: a cap's kill would lose the person's unsaved work.
 *
 * @param ctx - The operation's context.
 * @param display - The display.
 * @returns What it gives.
 * @throws ToolError RESOURCE_BUSY when the GPU, the machine's engine slots or memory stay held past
 *   its wait, or at once when another editor holds the GPU slot it needs.
 */
export async function startEditor(ctx: Context, display: EditorDisplay): Promise<StartedEditor> {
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
    render: display === 'gpu' ? display : undefined,
    env,
    command: { wrapper: true },
  } as const
  const starting = admitStarted(ctx, run, async (start): Promise<StartedEditor> => {
    if (!ctx.ws.isWorktree)
      return start(command(opensHeadless(ctx, display) ? [headlessArgument] : [])).process
    const { args, shown } = await worktreeDrawing(ctx, display, env)
    const started = await withEditorPorts(
      ctx,
      (ports) => start(command([...args, ...portArguments(ports)])).process,
    )
    return { ...started, display: shown }
  })
  try {
    return await starting
  } catch (error) {
    await closeUnusedDisplay(ctx)
    throw error
  }
}
