// What an engine run printed of its own: the lines a grep matches, or the log without the engine's
// boilerplate, so a probe's print output comes back in the run's result.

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

/** Whether each line is the engine's boilerplate; a continuation goes with the line it extends. */
function boilerplateFlags(all: readonly string[]): boolean[] {
  const flags: boolean[] = []
  for (const line of all)
    flags.push(
      continuation.test(line)
        ? (flags.at(-1) ?? false)
        : boilerplate.some((pattern) => pattern.test(line)),
    )
  return flags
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
 */
export function runLinesText(shown: RunLines, grep?: string): string {
  if (shown.lines.length === 0)
    return grep === undefined ? 'No output of its own.' : `No line matches /${grep}/.`
  const cut = shown.linesCut > 0 ? [`… ${shown.linesCut} more lines in the log`] : []
  return [...shown.lines, ...cut].join('\n')
}

/** `pattern` as the regular expression a grep matches lines with, or undefined if it isn't one. */
export function grepPattern(pattern: string): RegExp | undefined {
  try {
    return new RegExp(pattern, 'u')
  } catch {
    return undefined
  }
}
