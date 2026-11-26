// A verdict's words: its tally line and its failure text.
import type { Case, Outcome, Run } from './case.ts'

/** How many failures plain text shows in full, and names a tally line lists of each kind. */
const SHOWN = 10

/** Up to SHOWN of `cases`' names, and how many more. */
function names(cases: readonly Case[]): string {
  const more = cases.length - SHOWN
  const shown = cases.slice(0, SHOWN).map((c) => c.name)
  return more > 0 ? `${shown.join(', ')} and ${more} more` : shown.join(', ')
}

/** Why nothing ran: the selection's reason, else the cases the run expected and never got. */
function nothingLine(run: Run): string {
  const why = run.nothingToRun ?? ''
  if (why !== '') return `nothing ran: ${why}`
  const expected = run.expected ?? 0
  return expected > 0
    ? `nothing ran: ${expected} ${run.noun}s expected, none reported`
    : 'nothing ran'
}

/**
 * A run's verdicts on one line, failures first: `2 of 3 tests passed; FAIL b; ok a, c`, with the
 * cases it expected and never got, or `nothing ran: <why>`.
 */
export function tallyOf(run: Run, outcome: Outcome): string {
  if (outcome === 'nothing ran') return nothingLine(run)
  const unnamed = run.passedUnnamed ?? 0
  const count = run.cases.length + unnamed
  const total = Math.max(count, run.expected ?? 0)
  const failed = run.cases.filter((c) => !c.ok)
  const passed = run.cases.filter((c) => c.ok)
  return [
    `${count - failed.length} of ${total} ${run.noun}s passed`,
    total > count ? `${total - count} not reported` : '',
    failed.length > 0 ? `FAIL ${names(failed)}` : '',
    passed.length > 0 ? `ok ${names(passed)}` : '',
  ]
    .filter(Boolean)
    .join('; ')
}

/** A failed case's head: its name and point, measured against its bound, when, and how long it ran. */
function failureHead(failed: Case): string {
  const failure = failed.failure
  const point = failure?.point ?? 'failed'
  const against =
    failure?.measured === undefined
      ? ''
      : `: ${failure.measured}${failure.bound === undefined ? '' : ` against ${failure.bound}`}`
  const at = failure?.at === undefined ? '' : `, at ${failure.at}`
  const seconds = failed.seconds === undefined ? '' : ` (${failed.seconds} s)`
  return `FAIL ${failed.name}: ${point}${against}${at}${seconds}`
}

/** A failed case in full: its head, then its engine lines and replay, indented. */
function failureBlock(failed: Case): string {
  const text = failed.failure?.text ?? ''
  const below = [
    ...(text === '' ? [] : text.split('\n')),
    ...(failed.replay === undefined ? [] : [`replay: ${failed.replay}`]),
  ]
  return [failureHead(failed), ...below.map((line) => `  ${line}`)].join('\n')
}

/** The line, then the first SHOWN failures in full, and how many more `--json` lists. */
export function failureText(line: string, failures: readonly Case[]): string {
  const more = failures.length - SHOWN
  return [
    line,
    ...failures.slice(0, SHOWN).map((c) => failureBlock(c)),
    ...(more > 0 ? [`… ${more} more failures; --json lists them all`] : []),
  ].join('\n')
}
