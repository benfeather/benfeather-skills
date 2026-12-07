import { z } from 'zod'

/**
 * When a condition's skills are kept: it passes at least as large a share of the fixture's
 * checks as the baseline, and its median grader score beats the baseline's by at least the margin.
 */
export interface KeepRule {
  /** The condition every other is measured against, such as `none`. */
  readonly baseline: string
  /** How far the median grader score, a win share from 0 to 1, must beat the baseline's. */
  readonly margin: number
}

/** A keep rule as `fixture.json` holds it. */
export const KEEP_RULE_SCHEMA = z.strictObject({
  baseline: z.string().min(1),
  margin: z.number().gt(0).max(1),
})
