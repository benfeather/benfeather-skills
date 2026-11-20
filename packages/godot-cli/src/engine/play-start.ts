import { alive, ToolError, waitForLog } from 'dev-runtime'

import type { Context } from '../core/operations.ts'
import { managedProcesses, type ManagedProcess } from '../editor/processes.ts'
import { noDisplay } from './no-display.ts'

// Godot names its renderer and device once its window and rendering device are up.
const rendering = /^(?:Vulkan|OpenGL API|D3D12|Metal) .* - Using Device/u

// How long play watches a copy start: Godot fails its display within a second or two.
const START_WAIT_MS = 15_000

type Environment = Readonly<Record<string, string | undefined>>

/** The display variables a copy was given, for a failure to name. */
function displayOf(env: Environment): Record<string, string> {
  const names = ['WAYLAND_DISPLAY', 'DISPLAY', 'XDG_RUNTIME_DIR']
  return Object.fromEntries(
    names.flatMap((name) => {
      const value = env[name] ?? ''
      return value === '' ? [] : [[name, value]]
    }),
  )
}

/**
 * Waits for a played copy to show its window: Godot naming its renderer, or the wait running out
 * with the copy still alive. A copy that opens no window, or exits as it starts, fails play rather
 * than leave it reporting a game that isn't there.
 *
 * @param ctx - The checkout the copy plays in
 * @param started - The copy's process, as startProcess recorded it
 * @param env - The environment the copy was started with
 * @throws DISPLAY_UNAVAILABLE when Godot's display drivers all failed, PLAY_EXITED when it ended
 */
export async function playStarted(
  ctx: Context,
  started: ManagedProcess,
  env: Readonly<Record<string, string | undefined>>,
  waitMs = START_WAIT_MS,
): Promise<void> {
  const display = displayOf(env)
  let line: string
  try {
    line = await waitForStart(started, waitMs)
  } catch (error) {
    if (error instanceof ToolError && error.code === 'WAIT_TIMEOUT') return
    if (!(error instanceof ToolError) || error.code !== 'PROCESS_ENDED') throw error
    const ended = managedProcesses(ctx.ws).find((p) => p.name === started.name)
    throw new ToolError(
      'PLAY_EXITED',
      `The game exited as it started, before opening a window (state ${ended?.state ?? 'unknown'}). Log: ${started.log}.`,
      { log: started.log, display, ended, tail: error.details },
    )
  }
  if (!noDisplay.test(line)) return
  const shown = Object.entries(display).map(([name, value]) => `${name}=${value}`)
  throw new ToolError(
    'DISPLAY_UNAVAILABLE',
    `Godot opened no window: ${line} It was given ${shown.length > 0 ? shown.join(' ') : 'no display'}; check that the desktop session is live, or set WAYLAND_DISPLAY or DISPLAY. Log: ${started.log}.`,
    { log: started.log, display },
  )
}

/** The first log line that shows the copy's window up or its display failed. */
function waitForStart(started: ManagedProcess, waitMs: number): Promise<string> {
  return waitForLog(started.log, new RegExp(`${noDisplay.source}|${rendering.source}`, 'u'), {
    timeoutMs: waitMs,
    ended: () => !alive(started.pid, started.identity),
  })
}
