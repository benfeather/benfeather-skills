import { z } from 'zod'

import { verdictData, verdictOf, type VerdictData } from '../verdict/verdict.ts'

/** What merge-tests returns: the tests it picked, why, and the job whose pass it returned. */
export const testVerdictSchema = z.object({
  /** The tests the commit reaches, by path: those it played, or an earlier run did. */
  tests: z.array(z.string()).readonly(),
  /** Why those, in one line. */
  reason: z.string(),
  /** The job whose pass of these tests on this tree it returned, when it played none. */
  reused: z.string().optional(),
})

/** The GUT tests merge ran on a branch before it lands, and why. */
export type TestVerdict = z.infer<typeof testVerdictSchema>

/**
 * The verdict of a merge-tests run that played no test, for `why`: nothing ran, standing.
 * @param why - Why.
 * @returns The verdict of a merge-tests run that played no test, for `why`.
 */
export function nothingRan(why: string): VerdictData {
  const run = { noun: 'test', cases: [], nothingToRun: why }
  return verdictData(verdictOf(run), run.cases)
}
