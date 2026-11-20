// The GUI supervisor: `bun gui-worker.ts REQUEST` waits for a slot of the repository's pool, writes
// the request's marker once Blender starts, and holds the slot until Blender quits. Blender runs
// gui_start.py, which starts the MCP add-on on the request's port and answers in its status file.

import { join } from 'node:path'

import { atomicJson, cleanEnv, memoryScope, readJson, run, ToolError, withSlots } from 'dev-runtime'

import { pythonDir } from './blender.ts'
import { checkout } from './checkout.ts'
import { startDisplay, type PrivateDisplay } from './gui-display.ts'
import type { GuiRequest } from './gui-request.ts'
import { guiMemory } from './gui.ts'
import { blenderPool } from './limits.ts'

/** How long GUI Blender may stay open: a week. */
const openMs = 7 * 24 * 3600 * 1000

/**
 * GUI Blender's command line: the file, then the startup script with its port and status file. It
 * logs at info, which names its window system and GPU, so a Blender stuck before its window still
 * leaves a log. On the private display it draws with Vulkan, which reaches the GPU from Xvfb.
 */
export function guiCommand(request: Readonly<GuiRequest>): string[] {
  return [
    request.blender,
    '--log-level',
    'info',
    ...(request.desktop === true ? [] : ['--gpu-backend', 'vulkan']),
    ...(request.file === undefined ? [] : [request.file]),
    '--python',
    join(pythonDir, 'gui_start.py'),
    '--',
    String(request.port),
    request.status,
  ]
}

/** Runs GUI Blender as `request` asks, holding a slot, and writes its marker once it starts. */
export async function superviseGui(request: Readonly<GuiRequest>): Promise<number> {
  const ws = checkout(request.cwd)
  const env = cleanEnv()
  const command = memoryScope(guiCommand(request), guiMemory(env), env, true)
  // `gui stop` and a failed `gui` stop the supervisor: it stops Blender and its display with it, or
  // gives up its slot wait. One killed outright leaves them to its scope, which `gui stop` stops.
  const stop = new AbortController()
  let started = false
  let display: PrivateDisplay | null = null
  process.on('SIGTERM', () => {
    display?.stop()
    if (started) stop.abort()
    else process.exit(143)
  })
  const result = await withSlots(
    ws,
    1,
    // Detached, it waits however long; `gui` gives it up at its own deadline.
    { operation: 'blender-dev gui', env, pool: blenderPool(ws), waitMs: Number.POSITIVE_INFINITY },
    async (slotEnv) => {
      started = true
      if (request.desktop !== true) {
        display = (await openDisplay(request, slotEnv)) ?? null
        if (display === null) return { exitCode: 1 }
      }
      // Stopped while its display started: don't start Blender.
      if (stop.signal.aborted) {
        display?.stop()
        return { exitCode: 143 }
      }
      atomicJson(request.marker, { version: 1, state: 'running', command })
      try {
        return await run(command, {
          cwd: request.cwd,
          env: display?.env ?? slotEnv,
          timeoutMs: openMs,
          log: request.log,
          signal: stop.signal,
          resultOnAbort: true,
        })
      } finally {
        display?.stop()
      }
    },
  )
  return result.exitCode
}

/** `request`'s private display, or undefined once its status file says why there is none. */
async function openDisplay(
  request: Readonly<GuiRequest>,
  env: Readonly<Record<string, string | undefined>>,
): Promise<PrivateDisplay | undefined> {
  try {
    return await startDisplay(env, `${request.log}.xvfb`)
  } catch (error) {
    if (!(error instanceof ToolError)) throw error
    atomicJson(request.status, { state: 'failed', error: error.code, message: error.message })
    return undefined
  }
}

if (import.meta.main) {
  const [request] = process.argv.slice(2)
  if (request === undefined) throw new Error('usage: gui-worker.ts REQUEST')
  process.exitCode = await superviseGui(readJson<GuiRequest>(request))
}
