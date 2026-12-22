// A worktree's editor runs beside the main checkout's and other worktrees' editors, so it must
// neither open a window on the human's screen nor take another editor's ports. It opens on a
// private Xvfb display of its own (the `editor-display` process), drawn with software Vulkan or,
// when asked, the GPU, and binds its debugger, debug adapter and language server to ports no other
// editor holds (ports.ts). The MCP bridge needs nothing of the kind: the toolkit's plugin scans for
// a free port and registers it under the checkout's own path, which is how the server finds it.
import { readFileSync } from 'node:fs'

import { alive, waitForLog } from '@benfeather-skills/engine-runtime'

import { desktopEnvironment, x11Sockets } from '../core/desktop-display.ts'
import { editorPids } from '../core/editors.ts'
import { worktreeEditorEnvironment } from '../core/godot-data.ts'
import { present } from '../core/narrow.ts'
import type { Context } from '../core/operations.ts'
import { displayArgs, embeddedVersion, workingDriver } from '../engine/display-process.ts'
import { releaseXvfb, requireXvfb, startXvfb } from '../engine/xvfb.ts'
import { managedProcesses, startProcess, stopProcess } from './processes.ts'

/** The managed process that holds a worktree editor's private display. */
const displayProcess = 'editor-display'

/** Godot's argument for an editor with no window, which draws nothing. */
export const headlessArgument = '--headless'

/**
 * Where an editor opens: `headless`, with no window; `gpu`, a worktree's, off the screen but drawn
 * on the GPU; or on the display these variables name.
 */
export type EditorDisplay = 'headless' | 'gpu' | Readonly<Record<string, string>>

/**
 * Whether the checkout's editor opens headless: when asked to, and for a worktree's on macOS, which
 * has no private display to open it on, unless it draws on the GPU.
 * @param ctx - The operation's context.
 * @param display - The display.
 * @returns Whether the checkout's editor opens headless.
 */
export const opensHeadless = (ctx: Context, display: EditorDisplay): boolean =>
  display === 'headless' ||
  (display !== 'gpu' && ctx.ws.isWorktree && process.platform === 'darwin')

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
 * Stops the checkout's private display, if it runs, and gives its number back.
 * @param ctx - The operation's context.
 * @returns What stopProcess gives.
 */
export async function stopDisplay(ctx: Context): Promise<unknown> {
  const record = managedProcesses(ctx.ws).find((p) => p.name === displayProcess)
  const stopped = await stopProcess(ctx, displayProcess)
  if (record !== undefined) releaseXvfb(record)
  return stopped
}

/**
 * The environment that opens an editor on the checkout's private display: the running one, or a new
 * Xvfb. It has no Wayland, so nothing reaches the human's screen.
 * @param ctx - The operation's context.
 * @param render - What it draws with.
 * @returns The environment that opens an editor on the checkout's private display.
 */
async function privateDisplay(
  ctx: Context,
  render: 'software' | 'gpu',
): Promise<Record<string, string | undefined>> {
  const driver = workingDriver(render, ctx.env)
  let number = runningDisplay(ctx)
  if (number === null) {
    requireXvfb(ctx.env)
    await stopDisplay(ctx)
    const xvfb = startXvfb((command) => startProcess(ctx, displayProcess, command))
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
    display === 'headless' || (ctx.ws.isWorktree && process.platform === 'darwin')
      ? { ...ctx.env }
      : display === 'gpu' || ctx.ws.isWorktree
        ? { ...ctx.env, ...(await privateDisplay(ctx, display === 'gpu' ? 'gpu' : 'software')) }
        : { ...(await desktopEnvironment(ctx.env, x11Sockets)), ...display }
  delete merged['GODOT_MCP_RUNTIME']
  const env = Object.fromEntries(
    Object.entries(merged).filter((entry): entry is [string, string] => entry[1] !== undefined),
  )
  return ctx.ws.isWorktree ? worktreeEditorEnvironment(ctx.ws, env) : env
}

/**
 * How a worktree's editor draws: its Godot arguments, and the display it reports. On macOS one
 * drawn on the GPU runs in Godot's embedded mode, which opens no window.
 * @param ctx - The operation's context.
 * @param display - The display.
 * @param env - The environment it opens with.
 * @returns The arguments and the display.
 */
export async function worktreeDrawing(
  ctx: Context,
  display: EditorDisplay,
  env: Readonly<Record<string, string>>,
): Promise<{ args: readonly string[]; shown: string }> {
  if (opensHeadless(ctx, display)) return { args: [headlessArgument], shown: 'headless' }
  if (process.platform === 'darwin')
    return {
      args: displayArgs([], await embeddedVersion({ ...ctx, env }, 'gpu')),
      shown: 'embedded',
    }
  return {
    args: ['--display-driver', 'x11'],
    shown: present(env['DISPLAY'], 'the private display'),
  }
}

/**
 * Stops the private display opened for an editor that never started, which shows nothing.
 * @param ctx - The operation's context.
 */
export async function closeUnusedDisplay(ctx: Context): Promise<void> {
  if (editorPids(ctx.ws).length === 0) await stopDisplay(ctx)
}
