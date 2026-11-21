import { z } from 'zod'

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
