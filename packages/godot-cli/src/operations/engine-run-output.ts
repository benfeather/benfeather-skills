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
  return all.reduce<boolean[]>((flags, line) => {
    const previous = flags.at(-1) ?? false
    const dropped = continuation.test(line)
      ? previous
      : boilerplate.some((pattern) => pattern.test(line))
    return [...flags, dropped]
  }, [])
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

/** Whether `pattern` compiles as a JavaScript regular expression with the u flag, as grep's does. */
export function isRegex(pattern: string): boolean {
  try {
    new RegExp(pattern, 'u')
    return true
  } catch {
    return false
  }
}
