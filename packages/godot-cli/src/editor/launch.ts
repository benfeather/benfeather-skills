// How an editor opens: the main checkout's on the desktop, a worktree's offscreen beside the rest,
// each admitted as one drawn engine whose grants its process holds until it exits.
import { config } from '../core/config.ts'
import { present } from '../core/narrow.ts'
import type { Context } from '../core/operations.ts'
import { ignoreGenerated } from '../engine/godot.ts'
import { requireSetup } from '../setup/state.ts'
import { editorEnvironment, opensHeadless, type EditorDisplay } from './display.ts'
import { portArguments, withEditorPorts, type EditorPorts } from './ports.ts'
import { managedProcesses, type ManagedProcess } from './processes.ts'
import { seedDocCache } from './seed-doc-cache.ts'
import { admitStarted } from './started-engines.ts'

export type { EditorDisplay } from './display.ts'

/** The managed process name godot-cli's editor launcher runs under. */
const editorName = 'editor'

/** Godot's argument for an editor with no window. */
const headlessArgument = '--headless'

/**
 * Whether the checkout's running editor from startEditor is headless, so its replacement is too.
 * @param ctx - The operation's context.
 * @returns Whether it is headless.
 */
export const runsHeadless = (ctx: Context): boolean =>
  managedProcesses(ctx.ws).some(
    ({ name, state, command }) =>
      name === editorName && state === 'running' && command.includes(headlessArgument),
  )

/**
 * Starts the checkout's editor: the main checkout's on the desktop (or the display a closed editor
 * used, or headless), a worktree's on its private display, or headless on macOS, with ports reserved for it (withEditorPorts), beside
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
  display: EditorDisplay,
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
    const headless = opensHeadless(ctx, display)
    if (!ctx.ws.isWorktree) return start(command(headless ? [headlessArgument] : [])).process
    const driver = headless ? [headlessArgument] : ['--display-driver', 'x11']
    const started = await withEditorPorts(
      ctx,
      (ports) => start(command([...driver, ...portArguments(ports)])).process,
    )
    return {
      ...started,
      display: headless ? 'headless' : present(env['DISPLAY'], 'the private display'),
    }
  })
}
