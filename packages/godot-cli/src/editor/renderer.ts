// What an editor draws with, read from the line its Godot logs as it opens its renderer.
import { alive, followLog, waitForLog, type Workspace } from '@benfeather-skills/engine-runtime'

import { registryEditors } from '../core/editors.ts'
import type { Context } from '../core/operations.ts'
import { gpuFallbackIn, gpuUnavailable } from '../engine/display-process.ts'
import { headlessArgument } from './display.ts'
import { editorProcess, type ManagedProcess } from './processes.ts'
import { stopManaged } from './stop.ts'

/** Godot's line naming its device, or saying that Vulkan failed and it draws with OpenGL instead. */
const rendererLine = /Using Device|switching to OpenGL/iu

/**
 * What the checkout's running editor draws with, as its Godot says it: `headless`, or the line that
 * names its API and device; null for an editor godot-cli didn't start, or one that hasn't said.
 * @param ws - The checkout.
 * @returns What it draws with, or null.
 */
export function editorRenderer(ws: Workspace): string | null {
  const editor = editorProcess(ws)
  if (editor === undefined || !alive(editor.pid, editor.identity)) return null
  if (editor.command.includes(headlessArgument)) return 'headless'
  const lines = followLog(editor.log)().split('\n')
  return lines.findLast((line) => rendererLine.test(line))?.trim() ?? null
}

/**
 * Checks that an editor started to draw on the GPU does, and closes it when it doesn't, as soon as
 * it names its device: before it loads a scene too large to draw in software. One that registers
 * unnamed (a project that prints no header) passes, as does one that exits, which the wait for its
 * registration reports.
 * @param ctx - The operation's context.
 * @param closed - The editors just closed, whose registry entries may outlast them.
 * @param launcher - The new editor's launcher.
 * @param deadline - When the wait for the editor ends.
 * @throws ToolError RENDERER_UNAVAILABLE when it draws in software or fell back from its driver.
 */
export async function requireGpuDrawing(
  ctx: Context,
  closed: readonly number[],
  launcher: ManagedProcess,
  deadline: number,
): Promise<void> {
  const opened = () =>
    !alive(launcher.pid, launcher.identity) ||
    registryEditors(ctx.ws).some(({ pid }) => !closed.includes(pid))
  let line: string
  try {
    line = await waitForLog(launcher.log, rendererLine, {
      signal: ctx.signal,
      timeoutMs: deadline - Date.now(),
      ended: opened,
    })
  } catch {
    ctx.signal.throwIfAborted()
    return
  }
  const fallback = gpuFallbackIn(line)
  if (fallback === undefined) return
  await stopManaged(ctx)
  throw gpuUnavailable(fallback, launcher.log)
}
