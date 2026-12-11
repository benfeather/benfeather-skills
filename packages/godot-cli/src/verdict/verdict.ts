// A run's verdict from its cases: the one place pass or fail, the tally line and the failure text
// are decided.
import { ToolError } from '@benfeather-skills/engine-runtime'

import type { Case, Run, Verdict, Outcome } from './case.ts'
import { failureText, tallyOf } from './verdict-text.ts'

export type { Case, Failure, Run, Verdict } from './case.ts'

/**
 * How many counted cases a run reported, the unnamed passes included.
 * @param run - The run.
 * @returns How many counted cases a run reported, the unnamed passes included.
 */
const reported = (run: Run): number =>
  run.cases.filter((c) => c.counted !== false).length + (run.passedUnnamed ?? 0)

function outcomeOf(run: Run, failures: readonly Case[]): Outcome {
  if (reported(run) === 0 && failures.length === 0) return 'nothing ran'
  return failures.length > 0 || reported(run) < (run.expected ?? 0) ? 'failed' : 'passed'
}

/**
 * The verdict of `run`: nothing ran when it reported no case, failed when a case (a run-wide
 * problem among them) failed or it reported fewer than it expected, else passed.
 *
 * @param run - The run's cases and what it meant to run
 * @returns Its outcome, tally line, failed cases and failure text
 */
export function verdictOf(run: Run): Verdict {
  const failures = run.cases.filter((c) => !c.ok)
  const outcome = outcomeOf(run, failures)
  const line = tallyOf(run, outcome)
  return { outcome, line, failures, text: failureText(line, failures) }
}

/** What an operation adds to its failure: a note after the verdict's text, and details of its own. */
export type Refusal = Readonly<{
  /** What the run's cases leave unsaid, such as what to do next; follows the verdict's text. */
  note?: string
  details?: Readonly<Record<string, unknown>>
}>

/**
 * The verdict of `run` when it may stand: passed, or nothing ran for the reason a selection by
 * change gave. A failure's message is the verdict's text, then `more.note`, and its details carry
 * the verdict's outcome and line with every case, as a pass's data does, beside `more.details`.
 *
 * @param run - The run's cases and what it meant to run
 * @param code - The ToolError code the operation fails with
 * @param more - What the operation adds to its failure
 * @returns The verdict
 * @throws `code` for a failed run, and for one in which nothing ran without `nothingToRun`
 */
export function requireVerdict(run: Run, code: string, more: Refusal = {}): Verdict {
  const verdict = verdictOf(run)
  const stands =
    verdict.outcome === 'passed' ||
    (verdict.outcome === 'nothing ran' && (run.nothingToRun ?? '') !== '')
  if (stands) return verdict
  const note = more.note ?? ''
  throw new ToolError(code, note === '' ? verdict.text : `${verdict.text}\n${note}`, {
    ...more.details,
    ...verdictData(verdict, run.cases),
  })
}

/** What a result carries of its verdict: its outcome and line, and every case. */
export type VerdictData = {
  readonly verdict: Pick<Verdict, 'outcome' | 'line'>
  readonly cases: readonly Case[]
}

/**
 * What a result carries of its verdict, in a pass's data and a failure's details alike: its outcome
 * and line, which the job views read, and every case.
 * @param verdict - The verdict.
 * @param cases - The cases.
 * @returns What a result carries of its verdict, in a pass's data and a failure's details alike.
 */
export function verdictData(verdict: Verdict, cases: readonly Case[]): VerdictData {
  return { verdict: { outcome: verdict.outcome, line: verdict.line }, cases }
}
