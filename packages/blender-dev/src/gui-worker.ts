// The GUI supervisor: `bun gui-worker.ts REQUEST` waits its turn for a slot of the repository's
// pool and GUI Blender's memory claim, writes the request's marker once Blender starts, and passes
// both to Blender, which holds them until it quits. Blender runs gui_start.py, which starts the MCP
// add-on on the request's port and answers in its status file.

import { join } from 'node:path'

import {
  admit,
  admittedCommand,
  atomicJson,
  cleanEnv,
  localMachine,
  readJson,
  run,
  ToolError,
  type Admission,
  type Machine,
  type ProcessResult,
} from '@benfeather-skills/engine-runtime'

import { pythonDir } from './blender.ts'
import { checkout } from './checkout.ts'
import { startDisplay } from './gui-display.ts'
import type { GuiRequest } from './gui-request.ts'
import { blenderCaller, guiEngine } from './limits.ts'

/** How long GUI Blender may stay open: a week. */
const openMs = 7 * 24 * 3600 * 1000

/**
 * GUI Blender's command line: the file, then the startup script with its port and status file. It
 * logs at info, which names its window system and GPU, so a Blender stuck before its window still
 * leaves a log. On the private display it draws with Vulkan, which reaches the GPU from Xvfb.
 * @param request - The GUI request: its file, port and status file.
 * @returns The command line.
 */
export function guiCommand(request: Readonly<GuiRequest>): string[] {
  return [
    request.blender,
    '--log-level',
    'info',
    ...(request.nativeDisplay === true ? [] : ['--gpu-backend', 'vulkan']),
    ...(request.file === undefined ? [] : [request.file]),
    '--python',
    join(pythonDir, 'gui_start.py'),
    '--',
    String(request.port),
    request.status,
  ]
}

/** GUI Blender started: its pid, which holds its admission, and its exit. */
type StartedGui = Readonly<{ pid: number; exited: Promise<ProcessResult> }>

/** What stops a supervisor's GUI Blender, and where it gives the stop of the display it opened. */
type Supervision = Readonly<{ stop: AbortSignal; opened: (stopDisplay: () => void) => void }>

/**
 * Starts GUI Blender as `request` asks inside `held`, on a private display unless on the native
 * one, under no memory cap; its marker written as it starts. Resolves once Blender is spawned.
 *
 * @throws ToolError as the display fails; the stop's reason once stopped before Blender starts.
 * @param request - The GUI request.
 * @param held - The admission Blender runs inside.
 * @param supervision - The supervisor's stop, and where it hears of the display's.
 * @returns The started Blender.
 */
async function startGui(
  request: Readonly<GuiRequest>,
  held: Admission,
  supervision: Supervision,
): Promise<StartedGui> {
  const display =
    request.nativeDisplay === true ? undefined : await startDisplay(held.env, `${request.log}.xvfb`)
  if (display !== undefined) supervision.opened(display.stop)
  supervision.stop.throwIfAborted()
  const { command, env } = admittedCommand(held, guiCommand(request), {
    env: display?.env,
    wrapper: true,
  })
  atomicJson(request.marker, { version: 1, state: 'running', command })
  const spawned = Promise.withResolvers<number>()
  const options = {
    cwd: request.cwd,
    env,
    timeoutMs: openMs,
    log: request.log,
    signal: supervision.stop,
    resultOnAbort: true,
    started: spawned.resolve,
  }
  const exited = (async () => {
    try {
      return await run(command, options)
    } finally {
      display?.stop()
    }
  })()
  const pid = await Promise.race([spawned.promise, exited])
  if (typeof pid !== 'number') throw new ToolError('GUI_NOT_STARTED', 'GUI Blender did not start.')
  return { pid, exited }
}

/**
 * Runs GUI Blender as `request` asks, admitted as one drawn engine claiming its memory, held by
 * Blender until it quits, and writes its marker once it starts. A failure before Blender starts
 * answers in the status file. Returns Blender's exit code: 1 for that failure, 143 when stopped
 * before Blender.
 * @param request - The GUI request.
 * @param machine - The machine admission reads.
 * @returns The supervisor's exit code.
 */
export async function superviseGui(
  request: Readonly<GuiRequest>,
  machine: Machine = localMachine(),
): Promise<number> {
  const ws = checkout(request.cwd)
  const env = cleanEnv()
  // Detached, it waits however long; `gui` gives it up at its own deadline.
  const caller = blenderCaller(ws, { env, machine, waitMs: Number.POSITIVE_INFINITY })
  const stop = new AbortController()
  let stopDisplay: (() => void) | undefined
  let admitted = false
  // `gui stop` and a failed `gui` stop the supervisor: it stops Blender and its display with it, or
  // gives up its wait. One killed outright leaves them to its scope, which `gui stop` stops.
  process.on('SIGTERM', () => {
    stopDisplay?.()
    if (admitted) stop.abort()
    else process.exit(143)
  })
  const supervision: Supervision = {
    stop: stop.signal,
    opened: (stopOpened) => {
      stopDisplay = stopOpened
    },
  }
  try {
    const guiRun = {
      operation: 'blender-dev gui',
      engines: [guiEngine(env)],
      holder: 'started',
      inside: caller,
    } as const
    const gui = await admit(ws, guiRun, (held) => {
      admitted = true
      return startGui(request, held, supervision)
    })
    return (await gui.exited).exitCode
  } catch (error) {
    stopDisplay?.()
    if (stop.signal.aborted) return 143
    if (!(error instanceof ToolError)) throw error
    atomicJson(request.status, { state: 'failed', error: error.code, message: error.message })
    return 1
  }
}

if (import.meta.main) {
  const [request] = process.argv.slice(2)
  if (request === undefined) throw new Error('usage: gui-worker.ts REQUEST')
  process.exitCode = await superviseGui(readJson<GuiRequest>(request))
}
