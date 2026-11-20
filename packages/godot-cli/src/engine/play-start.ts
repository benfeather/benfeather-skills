import { alive, ToolError, waitForLog } from 'dev-runtime'

import type { Context } from '../core/operations.ts'
import { managedProcesses, stopProcess, type ManagedProcess } from '../editor/processes.ts'
import { noDisplay } from './no-display.ts'

// Godot names its renderer and device once its window and rendering device are up.
const rendering = /^(?:Vulkan|OpenGL API|D3D12|Metal) .* - Using Device/u

// Godot's last word when every display driver failed. One driver's failure (Wayland's, a window
// that timed out) is followed by the next driver's attempt, which may open the window.
const allDriversFailed = /^ERROR: Unable to create DisplayServer/u

// How long play watches a copy start: Godot fails its display within a second or two.
const START_WAIT_MS = 15_000

/** The display variables a copy was given, for a failure to name. */
function displayOf(env: Context['env']): Record<string, string> {
  const names = ['WAYLAND_DISPLAY', 'DISPLAY', 'XDG_RUNTIME_DIR']
  return Object.fromEntries(
    names.flatMap((name) => {
      const value = env[name] ?? ''
      return value === '' ? [] : [[name, value]]
    }),
  )
}

/** The failure for a copy whose display drivers all failed, naming each driver's own error. */
function displayUnavailable(
  started: ManagedProcess,
  display: Readonly<Record<string, string>>,
  tail: string,
): ToolError {
  const errors = tail.split('\n').filter((line) => noDisplay.test(line))
  const shown = Object.entries(display).map(([name, value]) => `${name}=${value}`)
  return new ToolError(
    'DISPLAY_UNAVAILABLE',
    `Godot opened no window: ${errors.join(' ')} It was given ${shown.length > 0 ? shown.join(' ') : 'no display'}; check that the desktop session is live, or set WAYLAND_DISPLAY or DISPLAY. Log: ${started.log}.`,
    { log: started.log, display, errors },
  )
}

/** Why a copy that ended before showing its window failed, from the log tail the wait kept. */
function endedFailure(
  ctx: Context,
  started: ManagedProcess,
  display: Readonly<Record<string, string>>,
  ended: Readonly<ToolError>,
): ToolError {
  const tail = typeof ended.details === 'string' ? ended.details : ''
  if (noDisplay.test(tail)) return displayUnavailable(started, display, tail)
  const record = managedProcesses(ctx.ws).find((p) => p.name === started.name)
  return new ToolError(
    'PLAY_EXITED',
    `The game exited as it started, before opening a window (state ${record?.state ?? 'unknown'}). Log: ${started.log}.`,
    { log: started.log, display, ended: record, tail },
  )
}

/** Why a copy that showed no window failed, or null when it is still starting. */
async function startFailure(
  ctx: Context,
  started: ManagedProcess,
  display: Readonly<Record<string, string>>,
  waitMs: number,
): Promise<ToolError | null> {
  try {
    const line = await waitForStart(started, waitMs)
    return allDriversFailed.test(line)
      ? displayUnavailable(started, display, await Bun.file(started.log).text())
      : null
  } catch (error) {
    if (error instanceof ToolError && error.code === 'WAIT_TIMEOUT') return null
    if (!(error instanceof ToolError) || error.code !== 'PROCESS_ENDED') throw error
    return endedFailure(ctx, started, display, error)
  }
}

/**
 * Waits for a played copy to show its window: Godot naming its renderer, or the wait running out
 * with the copy still alive. A copy that opens no window, or exits as it starts, is stopped and
 * fails play rather than leave it reporting a game that isn't there.
 *
 * @param ctx - The checkout the copy plays in
 * @param started - The copy's process, as startProcess recorded it
 * @param env - The environment the copy was started with
 * @param waitMs - How long to watch before taking a still-live copy as running
 * @throws DISPLAY_UNAVAILABLE when Godot's display drivers all failed, PLAY_EXITED when it ended
 */
export async function playStarted(
  ctx: Context,
  started: ManagedProcess,
  env: Context['env'],
  waitMs = START_WAIT_MS,
): Promise<void> {
  try {
    const failure = await startFailure(ctx, started, displayOf(env), waitMs)
    if (failure !== null) throw failure
  } catch (error) {
    await stopProcess(ctx, started.name)
    throw error
  }
}

/** The first log line that shows the copy's window up or every display driver failed. */
function waitForStart(started: ManagedProcess, waitMs: number): Promise<string> {
  return waitForLog(
    started.log,
    new RegExp(`${allDriversFailed.source}|${rendering.source}`, 'u'),
    { timeoutMs: waitMs, ended: () => !alive(started.pid, started.identity) },
  )
}
