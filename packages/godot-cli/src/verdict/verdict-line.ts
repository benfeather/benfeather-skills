// What a result carries of its verdict (verdictData), read back by the job views, verify's steps
// and the commit hook's text, whichever operation gave it.
import type { Result } from '@benfeather-skills/engine-runtime'
import { z } from 'zod'

import type { Outcome } from './case.ts'

/** An operation's result, as the job views read it. */
export type ResultView = Readonly<Pick<Result, 'ok' | 'data'>> & {
  readonly error: Readonly<NonNullable<Result['error']>> | null
}

/** The part of a value that carries a verdict (verdictData): a pass's data or a failure's details. */
const carried = z.object({
  verdict: z.object({
    outcome: z.enum(['passed', 'failed', 'nothing ran']),
    line: z.string(),
  }),
  cases: z.array(z.object({ name: z.string(), ok: z.boolean() })).optional(),
})

/** A verdict as a result carries it: its outcome and line, and its cases' names and verdicts. */
export type CarriedVerdict = Readonly<{
  outcome: Outcome
  line: string
  cases: readonly Readonly<{ name: string; ok: boolean }>[]
}>

/**
 * The verdict `value` carries (a pass's data, a failure's details, a step's data), or null for a
 * value that carries none, such as an older record's or another operation's.
 * @param value - The value.
 * @returns The verdict `value` carries.
 */
export function carriedVerdict(value: unknown): CarriedVerdict | null {
  const parsed = carried.safeParse(value)
  if (!parsed.success) return null
  const { verdict, cases } = parsed.data
  return { outcome: verdict.outcome, line: verdict.line, cases: cases ?? [] }
}

/**
 * The verdict a result carries, from its data when it passed and its details when it failed.
 * @param result - The result.
 * @returns The verdict a result carries, from its data when it passed and its details when it
 *   failed.
 */
const resultVerdict = (result: ResultView): CarriedVerdict | null =>
  carriedVerdict(result.ok ? result.data : result.error?.details)

/**
 * The tally line a result carries of its verdict, for the job views, or null for a result of an
 * older shape or one that carries no verdict.
 * @param result - The result.
 * @returns The tally line a result carries of its verdict, for the job views.
 */
export function verdictLine(result: ResultView): string | null {
  return resultVerdict(result)?.line ?? null
}

/**
 * The tally line a failed result carries without the cases that passed (`1 of 3 tests passed; FAIL
 * b`), for a reader of the evidence citing it, or null when it carries none.
 * @param result - The result.
 * @returns The tally line a failed result carries without the cases that passed.
 */
export function failedLine(result: ResultView): string | null {
  const line = verdictLine(result)
  if (line === null) return null
  // tallyOf lists the passed cases last, as `ok …`.
  return line
    .split('; ')
    .filter((part) => !part.startsWith('ok '))
    .join('; ')
}
