// What an engine run printed of its own: the lines a grep matches, or the log without the engine's
// boilerplate, so a probe's print output comes back in the run's result.

import { closeSync, fstatSync, openSync, readSync } from 'node:fs'

import { fullOutput, type ProcessResult } from '@benfeather-skills/engine-runtime'

/** The most lines of its own output an engine run's result shows; the rest stay in its log. */
const SHOWN_LINES = 80

/** Lines Godot prints whatever it runs, which no probe asked for. */
const boilerplate: readonly RegExp[] = [
  /^\s*$/u,
  // The banner and the renderer's driver line.
  /^Godot Engine v\d/u,
  /^(?:Vulkan|OpenGL(?: ES)?|OpenGL API|Metal|D3D12) .* - (?:Forward\+|Mobile|Compatibility) - Using Device/u,
  /^(?:MESA|WARNING: lavapipe is not a conformant)/u,
  // Editor-layout, filesystem-scan and import progress.
  /^\[\s*(?:\d+%|DONE)\s*\] /u,
  // The leaks and allocators Godot reports at exit, as engineErrors and type check's exitNoise name.
  /leaked at exit|still in use at exit|PagedAllocator|Orphan StringName|^Leaked instance/u,
]

/** A line that only extends the one before it: an error's source position or backtrace. */
const continuation = /^\s+(?:at: |\[\d+\] |GDScript backtrace)/u

/** Lines of an engine run's own output, up to SHOWN_LINES, with how many more its log holds. */
export type RunLines = Readonly<{
  lines: readonly string[]
  /** The lines past SHOWN_LINES, left in the log. */
  linesCut: number
}>

/**
 * Whether each line is the engine's boilerplate; a continuation goes with the line it extends.
 * @param all - Every one.
 * @returns Whether each line is the engine's boilerplate.
 */
function boilerplateFlags(all: readonly string[]): boolean[] {
  let previous = false
  return all.map((line) => {
    if (!continuation.test(line)) previous = boilerplate.some((pattern) => pattern.test(line))
    return previous
  })
}

/**
 * An engine run's own lines, in order and up to a cap: those `grep` matches when given, else every
 * line that isn't the engine's boilerplate (its banner, driver lines, progress and exit leaks).
 *
 * @param text - The run's whole output, its log
 * @param grep - The lines to keep, matched one line at a time; not global, so test keeps no state
 * @returns The first lines kept, and how many more there were
 */
export function runLines(text: string, grep?: RegExp): RunLines {
  const all = text.split('\n')
  const flags = grep === undefined ? boilerplateFlags(all) : []
  const kept = all.filter((l, i) => (grep === undefined ? flags[i] !== true : grep.test(l)))
  return { lines: kept.slice(0, SHOWN_LINES), linesCut: Math.max(0, kept.length - SHOWN_LINES) }
}

/**
 * Run lines as text: one per line, then how many more the log holds, or a line saying there were
 * none.
 *
 * @param shown - The lines runLines kept
 * @param grep - The pattern they matched, if any, which the empty case names
 * @returns The text.
 */
export function runLinesText(shown: RunLines, grep?: string): string {
  if (shown.lines.length === 0)
    return grep === undefined ? 'No output of its own.' : `No line matches /${grep}/.`
  const cut = shown.linesCut > 0 ? [`… ${shown.linesCut} more lines in the log`] : []
  return [...shown.lines, ...cut].join('\n')
}

/**
 * `pattern` as the regular expression a grep matches lines with, or undefined if it isn't one.
 * @param pattern - The pattern.
 * @returns The reg exp, or none.
 */
export function grepPattern(pattern: string): RegExp | undefined {
  try {
    return new RegExp(pattern, 'u')
  } catch {
    return undefined
  }
}

/**
 * The most of a log's start, and of its end, an engine run reads back: a script that floods its
 * output leaves gigabytes, which the start's first errors and the end's exit leaks outweigh.
 */
const END_BYTES = 4 * 2 ** 20

/**
 * `length` bytes of the file open as `fd` from `position`, as text.
 * @param fd - The file descriptor.
 * @param position - The position.
 * @param length - The length.
 * @returns The text.
 */
function readAt(fd: number, position: number, length: number): string {
  const buffer = Buffer.alloc(length)
  return buffer.toString('utf8', 0, readSync(fd, buffer, 0, length, position))
}

/**
 * A log's start and end, cut at whole lines, around a line saying what was left out.
 * @param log - The log file.
 * @returns A log's start and end, cut at whole lines, around a line saying what was left out.
 */
function logEnds(log: string): string | undefined {
  const fd = openSync(log, 'r')
  try {
    const { size } = fstatSync(fd)
    if (size <= 2 * END_BYTES) return undefined
    const start = readAt(fd, 0, END_BYTES)
    const end = readAt(fd, size - END_BYTES, END_BYTES)
    const cut = `… ${Math.round((size - 2 * END_BYTES) / 2 ** 20)} MB of output left out here; the log holds it all`
    return [start.slice(0, start.lastIndexOf('\n')), cut, end.slice(end.indexOf('\n') + 1)].join(
      '\n',
    )
  } finally {
    closeSync(fd)
  }
}

/**
 * An engine run's output, as runLines and its verdict read it: the whole log, or only its start and
 * end when it is too big to read back whole.
 *
 * @param result - The finished run
 * @returns An engine run's output, as runLines and its verdict read it.
 */
export function engineRunLog(result: ProcessResult): string {
  let ends: string | undefined
  try {
    ends = result.log === null ? undefined : logEnds(result.log)
  } catch {
    /* The log was removed with its job project; fullOutput falls back to the output's tail. */
  }
  // fullOutput strips the colour escapes from the output given in place of the log.
  return fullOutput(ends === undefined ? result : { ...result, log: null, output: ends })
}
