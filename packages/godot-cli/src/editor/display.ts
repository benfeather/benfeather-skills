// A worktree's editor runs beside the main checkout's and other worktrees' editors, so it must
// neither open a window on the human's screen nor take another editor's ports. It opens on a
// private Xvfb display of its own (the `editor-display` process, drawn with software Vulkan) and
// binds its debugger, debug adapter and language server to ports no other editor holds
// (ports.ts). The MCP
// bridge needs nothing of the kind: the toolkit's plugin scans for a free port and registers it
// under the checkout's own path, which is how the server finds it.
import { readFileSync } from 'node:fs'

import { alive, waitForLog } from '@benfeather-skills/engine-runtime'

import { desktopEnvironment, x11Sockets } from '../core/desktop-display.ts'
import { worktreeEditorEnvironment } from '../core/godot-data.ts'
import type { Context } from '../core/operations.ts'
import { vulkanDriver } from '../engine/visuals.ts'
import { requireXvfb } from '../engine/xvfb.ts'
import { managedProcesses, startProcess, stopProcess } from './processes.ts'

/** The managed process that holds a worktree editor's private display. */
export const displayProcess = 'editor-display'

/** Where an editor opens: `headless`, with no window, or on the display these variables name. */
export type EditorDisplay = 'headless' | Readonly<Record<string, string>>

/**
 * Whether the checkout's editor opens with no window: when asked to, and always for a worktree's on
 * macOS, which has no private display to open it on.
 * @param ctx - The operation's context.
 * @param display - The display.
 * @returns Whether the checkout's editor opens with no window.
 */
export const opensHeadless = (ctx: Context, display: EditorDisplay): boolean =>
  display === 'headless' || (ctx.ws.isWorktree && process.platform === 'darwin')

/** The display number Xvfb printed to its log, once it has. */
const displayLine = /^\d+$/u

async function displayNumber(ctx: Context, log: string, ended: () => boolean): Promise<string> {
  const line = await waitForLog(log, displayLine, {
    signal: ctx.signal,
    timeoutMs: 10_000,
    ended,
  })
  return line.trim()
}

/**
 * The display the checkout's running editor-display process serves, or null when none runs.
 * @param ctx - The operation's context.
 * @returns The display the checkout's running editor-display process serves, or null when none
 *   runs.
 */
function runningDisplay(ctx: Context): string | null {
  const record = managedProcesses(ctx.ws).find((p) => p.name === displayProcess)
  if (record === undefined || !alive(record.pid, record.identity)) return null
  try {
    const line = readFileSync(record.log, 'utf8')
      .split('\n')
      .find((l) => displayLine.test(l))
    return line === undefined ? null : line.trim()
  } catch {
    return null
  }
}

/**
 * The environment that opens an editor on the checkout's private display: the running one, or a new
 * Xvfb. It draws with software Vulkan and has no Wayland, so nothing reaches the human's screen.
 * @param ctx - The operation's context.
 * @returns The environment that opens an editor on the checkout's private display.
 */
async function privateDisplay(ctx: Context): Promise<Record<string, string | undefined>> {
  const driver = vulkanDriver('software', ctx.env)
  let number = runningDisplay(ctx)
  if (number === null) {
    requireXvfb(ctx.env)
    await stopProcess(ctx, displayProcess)
    const xvfb = startProcess(ctx, displayProcess, [
      'Xvfb',
      '-displayfd',
      '1',
      '-screen',
      '0',
      '1920x1080x24',
      '-nolisten',
      'tcp',
    ])
    number = await displayNumber(ctx, xvfb.log, () => !alive(xvfb.pid, xvfb.identity))
  }
  return {
    DISPLAY: `:${number}`,
    WAYLAND_DISPLAY: undefined,
    XDG_SESSION_TYPE: 'x11',
    VK_DRIVER_FILES: driver,
    VK_ICD_FILENAMES: driver,
  }
}

/**
 * The environment an editor opens with, without the variables it must not inherit.
 * @param ctx - The operation's context.
 * @param display - The display.
 * @returns The environment an editor opens with, without the variables it must not inherit.
 */
export async function editorEnvironment(
  ctx: Context,
  display: EditorDisplay,
): Promise<Record<string, string>> {
  const merged: Record<string, string | undefined> =
    display === 'headless' || opensHeadless(ctx, display)
      ? { ...ctx.env }
      : ctx.ws.isWorktree
        ? { ...ctx.env, ...(await privateDisplay(ctx)) }
        : { ...(await desktopEnvironment(ctx.env, x11Sockets)), ...display }
  delete merged['GODOT_MCP_RUNTIME']
  const env = Object.fromEntries(
    Object.entries(merged).filter((entry): entry is [string, string] => entry[1] !== undefined),
  )
  return ctx.ws.isWorktree ? worktreeEditorEnvironment(ctx.ws, env) : env
}
