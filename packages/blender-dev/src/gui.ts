// GUI Blender, as the MCP add-on needs it: started by a detached supervisor that takes a slot of
// the repository's pool, then runs Blender in a systemd scope whose MemoryHigh is the GUI's limit
// and MemoryMax a quarter above it, and gives the slot back when Blender quits. It takes no GPU
// lease: it would hold it for hours, and the card's one display draws it anyway.

import { resolve } from 'node:path'

import { launchWorker, memoryLimit, ToolError, type MemoryLimit, type Workspace } from 'dev-runtime'

import { findBlender } from './blender.ts'
import type { Session } from './execute.ts'

/** GUI Blender's resident limit, in GB, when BLENDER_DEV_GUI_MEMORY_GB doesn't set one. */
export const defaultGuiMemoryGB = 12

/** GUI Blender's limit: BLENDER_DEV_GUI_MEMORY_GB, else defaultGuiMemoryGB; 0 is none. */
export function guiMemory(
  env: Readonly<Record<string, string | undefined>>,
): MemoryLimit | undefined {
  const value = env['BLENDER_DEV_GUI_MEMORY_GB']
  const gb = value === undefined || value === '' ? defaultGuiMemoryGB : Number(value)
  if (!Number.isFinite(gb) || gb < 0)
    throw new ToolError('INVALID_ARGUMENT', 'BLENDER_DEV_GUI_MEMORY_GB must be a number of GB.')
  return memoryLimit(gb, 1, { setting: 'BLENDER_DEV_GUI_MEMORY_GB', owner: 'blender-dev-gui' })
}

/** What the GUI supervisor is asked to start. */
export interface GuiRequest {
  readonly cwd: string
  readonly blender: string
  readonly file?: string
}

/**
 * Starts GUI Blender on `file` (or none) under the supervisor, and returns once Blender runs, or
 * once ten seconds pass with the supervisor still waiting for a slot.
 */
export async function launchGui(
  session: Readonly<Session>,
  ws: Workspace,
  file: string | undefined,
): Promise<unknown> {
  const blender = findBlender(session.env)
  guiMemory(session.env)
  const request: GuiRequest = {
    cwd: session.cwd,
    blender: blender.path,
    ...(file === undefined ? {} : { file: resolve(session.cwd, file) }),
  }
  const launched = await launchWorker({
    ws,
    script: resolve(import.meta.dirname, 'gui-worker.ts'),
    request,
    env: session.env,
  })
  if (launched.started !== null)
    return { state: 'running', supervisor: launched.child.pid, file: request.file ?? null }
  if (launched.child.exitCode !== null)
    throw new ToolError(
      'GUI_NOT_STARTED',
      `The GUI supervisor exited ${launched.child.exitCode} before Blender started; its request is ${launched.request}.`,
    )
  return {
    state: 'waiting',
    supervisor: launched.child.pid,
    note: "GUI Blender waits for a slot of the repository's pool, and starts once one is free: blender-dev doctor shows who holds them.",
  }
}
