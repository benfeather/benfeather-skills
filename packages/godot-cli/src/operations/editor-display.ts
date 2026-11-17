// A worktree's editor runs beside the main checkout's and other worktrees' editors, so it must
// neither open a window on the human's screen nor take another editor's ports. It opens on a
// private Xvfb display of its own (the `editor-display` process, drawn with software Vulkan) and
// binds its debugger, debug adapter and language server to ports no other editor holds
// (editor-ports.ts). The MCP
// bridge needs nothing of the kind: the toolkit's plugin scans for a free port and registers it
// under the checkout's own path, which is how the server finds it.
import { readFileSync } from 'node:fs'

import { alive } from '../core/locks.ts'
import type { Context } from '../core/operations.ts'
import { waitForLog } from '../core/process.ts'
import { managedProcesses, startProcess, stopProcess } from './processes.ts'
import { requireXvfb, vulkanDriver } from './visuals.ts'

/** The managed process that holds a worktree editor's private display. */
export const displayProcess = 'editor-display'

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

/** The display the checkout's running editor-display process serves, or null when none runs. */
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
 */
export async function privateDisplay(ctx: Context): Promise<Record<string, string | undefined>> {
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
