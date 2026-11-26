import { z } from 'zod'

import type { ResultView } from '../verify/steps.ts'

/**
 * The part of a result that carries its verdict (verdictData): a pass's data or a failure's
 * details.
 */
const carried = z.object({ verdict: z.object({ line: z.string() }) })

/**
 * The tally line a result carries of its verdict, for the job views, or null for a result of an
 * older shape or another operation's.
 */
export function verdictLine(result: ResultView): string | null {
  const parsed = carried.safeParse(result.ok ? result.data : result.error?.details)
  return parsed.success ? parsed.data.verdict.line : null
}
