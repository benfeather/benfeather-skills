import { ToolError, waitForLog } from 'dev-runtime'

import type { Context } from '../core/operations.ts'
import { noDisplay } from './no-display.ts'

// Godot names its renderer and device once its window and rendering device are up.
const rendering = /^(?:Vulkan|OpenGL API|D3D12|Metal) .* - Using Device/u

// Godot's last word when every display driver failed. One driver's failure (Wayland's, a window
// that timed out) is followed by the next driver's attempt, which may open the window.
const allDriversFailed = /^ERROR: Unable to create DisplayServer/u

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
function displayUnavailable(copy: Parameters<typeof startFailure>[0], tail: string): ToolError {
  const display = displayOf(copy.env)
  const errors = tail.split('\n').filter((line) => noDisplay.test(line))
  const shown = Object.entries(display).map(([name, value]) => `${name}=${value}`)
  return new ToolError(
    'DISPLAY_UNAVAILABLE',
    `Godot opened no window: ${errors.join(' ')} It was given ${shown.length > 0 ? shown.join(' ') : 'no display'}; check that the desktop session is live, or set WAYLAND_DISPLAY or DISPLAY. Log: ${copy.log}.`,
    { log: copy.log, display, errors },
  )
}

/** Why a copy that ended before showing its window failed, from the log tail the wait kept. */
function endedFailure(
  copy: Parameters<typeof startFailure>[0],
  ended: Readonly<ToolError>,
): ToolError {
  const tail = typeof ended.details === 'string' ? ended.details : ''
  if (noDisplay.test(tail)) return displayUnavailable(copy, tail)
  const outcome = copy.outcome()
  return new ToolError(
    'PLAY_EXITED',
    `The game exited as it started, before opening a window (${outcome}). Log: ${copy.log}.`,
    { log: copy.log, display: displayOf(copy.env), outcome, tail },
  )
}

/**
 * Why a played copy showed no window: Godot's display drivers all failed (DISPLAY_UNAVAILABLE), or
 * it ended as it started (PLAY_EXITED). Null once Godot names its renderer, or when the wait runs
 * out with the copy still alive, as a copy then still starting is taken as running.
 *
 * @param copy - The copy, as play started it: its log, whether it ended and how, and its
 *   environment
 * @param waitMs - How long to watch before taking a still-live copy as running
 */
export async function startFailure(
  copy: Readonly<{
    log: string
    /** Whether the copy has ended. */
    ended: () => boolean
    /** How the copy ended, for a failure to name: its process state or exit status. */
    outcome: () => string
    /** The environment the copy was started with. */
    env: Context['env']
  }>,
  waitMs: number,
): Promise<ToolError | null> {
  try {
    const line = await waitForLog(
      copy.log,
      new RegExp(`${allDriversFailed.source}|${rendering.source}`, 'u'),
      { timeoutMs: waitMs, ended: copy.ended },
    )
    return allDriversFailed.test(line)
      ? displayUnavailable(copy, await Bun.file(copy.log).text())
      : null
  } catch (error) {
    if (error instanceof ToolError && error.code === 'WAIT_TIMEOUT') return null
    if (!(error instanceof ToolError) || error.code !== 'PROCESS_ENDED') throw error
    return endedFailure(copy, error)
  }
}
