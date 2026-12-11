// A verdict's words: its tally line and its failure text.
import type { Case, Outcome, Run } from './case.ts'

/** How many failures plain text shows in full, and names a tally line lists of each kind. */
const SHOWN = 10
/** How many characters of a run-wide problem's point a tally line shows; its block shows them all. */
const POINT_SHOWN = 80

/**
 * Up to SHOWN of `cases`' names, and how many more.
 * @param cases - The cases.
 * @returns The text.
 */
function names(cases: readonly Case[]): string {
  const more = cases.length - SHOWN
  const shown = cases.slice(0, SHOWN).map((c) => c.name)
  return more > 0 ? `${shown.join(', ')} and ${more} more` : shown.join(', ')
}

/**
 * Why nothing ran: the selection's reason, else the cases the run expected and never got.
 * @param run - The run.
 * @returns Why nothing ran.
 */
function nothingLine(run: Run): string {
  const why = run.nothingToRun ?? ''
  if (why !== '') return `nothing ran: ${why}`
  const expected = run.expected ?? 0
  return expected > 0
    ? `nothing ran: ${expected} ${run.noun}s expected, none reported`
    : 'nothing ran'
}

/**
 * A run-wide problem as the tally names it, its point cut at a word: `FAIL exit: hung`.
 * @param problem - The problem.
 * @returns A run-wide problem as the tally names it, its point cut at a word.
 */
function problemPart(problem: Case): string {
  const point = problem.failure?.point.replace(/\n.*/su, '') ?? 'failed'
  if (point.length <= POINT_SHOWN) return `FAIL ${problem.name}: ${point}`
  const cut = point.lastIndexOf(' ', POINT_SHOWN)
  return `FAIL ${problem.name}: ${point.slice(0, cut > 0 ? cut : POINT_SHOWN)} …`
}

/**
 * A run's verdicts on one line, failures first: `2 of 3 tests passed; FAIL b; ok a, c`, with the
 * cases it expected and never got and each failed run-wide problem, which counts as no case (`1 of
 * 2 tests passed; FAIL exit: hung`), or `nothing ran: <why>`.
 * @param run - The run.
 * @param outcome - The outcome.
 * @returns A run's verdicts on one line, failures first.
 */
export function tallyOf(run: Run, outcome: Outcome): string {
  if (outcome === 'nothing ran') return nothingLine(run)
  const counted = run.cases.filter((c) => c.counted !== false)
  const problems = run.cases.filter((c) => c.counted === false && !c.ok)
  const count = counted.length + (run.passedUnnamed ?? 0)
  const total = Math.max(count, run.expected ?? 0)
  const failed = counted.filter((c) => !c.ok)
  const passed = counted.filter((c) => c.ok)
  return [
    `${count - failed.length} of ${total} ${run.noun}s passed`,
    total > count ? `${total - count} not reported` : '',
    ...problems.map((problem) => problemPart(problem)),
    failed.length > 0 ? `FAIL ${names(failed)}` : '',
    passed.length > 0 ? `ok ${names(passed)}` : '',
  ]
    .filter(Boolean)
    .join('; ')
}

/**
 * A failed case's head: its name and point, measured against its bound, when, and how long it ran,
 * unless what it measured was that time, as a timed-out run's is.
 * @param failed - The failed.
 * @returns A failed case's head.
 */
function failureHead(failed: Case): string {
  const failure = failed.failure
  const point = failure?.point ?? 'failed'
  const against =
    failure?.measured === undefined
      ? ''
      : `: ${failure.measured}${failure.bound === undefined ? '' : ` against ${failure.bound}`}`
  const at = failure?.at === undefined ? '' : `, at ${failure.at}`
  const ran = failed.seconds === undefined ? undefined : `${failed.seconds} s`
  const seconds = ran === undefined || ran === failure?.measured ? '' : ` (${ran})`
  return `FAIL ${failed.name}: ${point}${against}${at}${seconds}`
}

/**
 * A failed case in full: its head, then its engine lines and replay, indented.
 * @param failed - The failed.
 * @returns A failed case in full.
 */
function failureBlock(failed: Case): string {
  const text = failed.failure?.text ?? ''
  const below = [
    ...(text === '' ? [] : text.split('\n')),
    ...(failed.replay === undefined ? [] : [`replay: ${failed.replay}`]),
  ]
  return [failureHead(failed), ...below.map((line) => `  ${line}`)].join('\n')
}

/**
 * The line, then the first SHOWN failures in full, and how many more `--json` lists.
 * @param line - The line.
 * @param failures - The failures.
 * @returns The line, then the first SHOWN failures in full, and how many more `--json` lists.
 */
export function failureText(line: string, failures: readonly Case[]): string {
  const more = failures.length - SHOWN
  return [
    line,
    ...failures.slice(0, SHOWN).map((c) => failureBlock(c)),
    ...(more > 0 ? [`… ${more} more failures; --json lists them all`] : []),
  ].join('\n')
}
