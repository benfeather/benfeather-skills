import { ToolError, type ProcessResult } from '@benfeather-skills/engine-runtime'

import { engineErrors } from '../core/engine-errors.ts'
import { noDisplay } from './no-display.ts'
import { type RunLines, runLinesText } from './run-output.ts'

const SHOWN_ERRORS = 12

/**
 * The first lines of `text` that `pattern` matches line by line.
 * @param text - The text.
 * @param pattern - The pattern.
 * @returns The first lines of `text` that `pattern` matches line by line.
 */
function matchingLines(text: string, pattern: RegExp): string[] {
  const line = new RegExp(pattern.source, 'u')
  return text
    .split('\n')
    .filter((l) => line.test(l))
    .slice(0, SHOWN_ERRORS)
}

/**
 * The first lines of Godot's output that engineErrors fails: errors and leaks at exit.
 * @param text - The text.
 * @returns The first lines of Godot's output that engineErrors fails.
 */
export function engineErrorLines(text: string): string[] {
  return matchingLines(text, engineErrors)
}

/**
 * The log line at which engine run stops Godot rather than wait out its timeout: a failed display,
 * and, unless errors are allowed, a SCRIPT ERROR, which fails the run anyway and leaves a -s script
 * that never reaches quit() running.
 *
 * @param allowErrors - Whether logged errors leave the run's verdict to its exit status
 * @returns The log line at which engine run stops Godot rather than wait out its timeout.
 */
export function engineRunStop(allowErrors: boolean): RegExp {
  return allowErrors ? noDisplay : new RegExp(`${noDisplay.source}|^SCRIPT ERROR:`, 'mu')
}

/** A finished engine run, with what its verdict needs. */
export type EngineRun = {
  readonly result: ProcessResult
  /** Its output, as engineRunLog reads it. */
  readonly text: string
  readonly allowErrors: boolean
  /** Appended to a failure's message: what the import cache's refresh did, if anything. */
  readonly note: string
  /** The run's grep, if given: its pattern and the lines it matched, which a failure shows too. */
  readonly grep?: Readonly<{ pattern: string; shown: RunLines }> | undefined
}

/**
 * A failure's message and details with the grep's lines added, when the run had a grep.
 * @param grep - The grep.
 * @returns A failure's message and details with the grep's lines added, when the run had a grep.
 */
function withGrep(grep: EngineRun['grep']) {
  if (grep === undefined) return { message: '', fields: {} }
  const text = runLinesText(grep.shown, grep.pattern).replaceAll(/^/gmu, '  ')
  return { message: `\nLines matching /${grep.pattern}/:\n${text}`, fields: grep.shown }
}

/**
 * Fails an engine run that found no display, timed out, logged an error (unless allowed) or exited
 * nonzero, naming the first error line, the log and the lines its grep matched.
 *
 * @param engineRun - The engine run.
 * @param engineRun.result - The result.
 * @param engineRun.text - The text.
 * @param engineRun.allowErrors - The allow errors.
 * @param engineRun.note - The note.
 * @param engineRun.grep - The grep.
 * @throws DISPLAY_UNAVAILABLE, PROCESS_TIMEOUT, ENGINE_ERROR or PROCESS_FAILED, with the result
 */
export function requireEngineRun({ result, text, allowErrors, note, grep }: EngineRun): void {
  const matched = withGrep(grep)
  const log = result.log === null ? '' : ` Log: ${result.log}.`
  const tail = `${note}${matched.message}`
  const details = { ...result, ...matched.fields }
  const [display] = matchingLines(text, noDisplay)
  if (display !== undefined)
    throw new ToolError(
      'DISPLAY_UNAVAILABLE',
      `Godot found no display to draw on: ${display} Leave render unset, or pass --headless, when the run needn't draw, as a -s probe seldom does; to draw, give render software or gpu, which draws on a private display (an Xvfb, or a headless Wayland compositor with display wayland).${log}`,
      result,
    )
  const errors = allowErrors ? [] : engineErrorLines(text)
  const first = errors.length > 0 ? `, first: ${errors[0]}` : ''
  if (result.timedOut)
    throw new ToolError('PROCESS_TIMEOUT', `Godot timed out${first}.${log}${tail}`, details)
  if (errors.length > 0)
    throw new ToolError(
      'ENGINE_ERROR',
      `Godot exited ${result.exitCode} and logged ${errors.length === SHOWN_ERRORS ? 'at least ' : ''}${errors.length} errors${first} (pass allowErrors if they are expected).${log}${tail}`,
      { ...details, errors },
    )
  if (result.exitCode !== 0)
    throw new ToolError('PROCESS_FAILED', `Godot exited ${result.exitCode}.${log}${tail}`, details)
}
