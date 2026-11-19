import { ToolError, fullOutput, type ProcessResult } from 'dev-runtime'

import { engineErrors } from './godot.ts'

const SHOWN_ERRORS = 12

// Godot opened no window: every display driver failed. X11's own failure is left out, as Godot
// falls back to Wayland after it.
const noDisplay =
  /^ERROR: (?:Can't connect to a Wayland display|Could not create window|Unable to create DisplayServer)/mu

/** The first lines of `text` that `pattern` matches line by line. */
function matchingLines(text: string, pattern: RegExp): string[] {
  const line = new RegExp(pattern.source, 'u')
  return text
    .split('\n')
    .filter((l) => line.test(l))
    .slice(0, SHOWN_ERRORS)
}

/** The first lines of Godot's output that engineErrors fails: errors and leaks at exit. */
export function engineErrorLines(text: string): string[] {
  return matchingLines(text, engineErrors)
}

/**
 * The log line at which engine run stops Godot rather than wait out its timeout: a failed display,
 * and, unless errors are allowed, a SCRIPT ERROR, which fails the run anyway and leaves a -s script
 * that never reaches quit() running.
 *
 * @param allowErrors - Whether logged errors leave the run's verdict to its exit status
 */
export function engineRunStop(allowErrors: boolean): RegExp {
  return allowErrors ? noDisplay : new RegExp(`${noDisplay.source}|^SCRIPT ERROR:`, 'mu')
}

/** A finished engine run, with what its verdict needs. */
export type EngineRun = {
  readonly result: ProcessResult
  readonly allowErrors: boolean
  /** Appended to a failure's message: what the import cache's refresh did, if anything. */
  readonly note: string
}

/**
 * Fails an engine run that found no display, timed out, logged an error (unless allowed) or exited
 * nonzero, naming the first error line and the log.
 *
 * @throws DISPLAY_UNAVAILABLE, PROCESS_TIMEOUT, ENGINE_ERROR or PROCESS_FAILED, with the result
 */
export function requireEngineRun({ result, allowErrors, note }: EngineRun): void {
  const text = fullOutput(result)
  const log = result.log === null ? '' : ` Log: ${result.log}.`
  const [display] = matchingLines(text, noDisplay)
  if (display !== undefined)
    throw new ToolError(
      'DISPLAY_UNAVAILABLE',
      `Godot found no display to draw on: ${display} A desktop's DISPLAY or WAYLAND_DISPLAY in the environment can be out of reach of engine run's private namespace. Pass --headless when the run needn't draw, as a -s probe seldom does; to draw, run it inside render run (--mode software or gpu), which gives it a private display.${log}`,
      result,
    )
  const errors = allowErrors ? [] : engineErrorLines(text)
  const first = errors.length > 0 ? `, first: ${errors[0]}` : ''
  if (result.timedOut)
    throw new ToolError('PROCESS_TIMEOUT', `Godot timed out${first}.${log}${note}`, result)
  if (errors.length > 0)
    throw new ToolError(
      'ENGINE_ERROR',
      `Godot exited ${result.exitCode} and logged ${errors.length === SHOWN_ERRORS ? 'at least ' : ''}${errors.length} errors${first} (pass allowErrors if they are expected).${log}${note}`,
      { ...result, errors },
    )
  if (result.exitCode !== 0)
    throw new ToolError('PROCESS_FAILED', `Godot exited ${result.exitCode}.${log}${note}`, result)
}
