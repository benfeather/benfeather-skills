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
  /**
   * Two conditions settled against each other, such as a skill's rewrite and its current text:
   * the higher score wins by at least the margin, and the one with fewer words wins short of it.
   */
  readonly tie?: readonly [string, string]
}

/**
 * How far below the margin a score difference may fall and still reach it: scores are shares, so
 * 8/12 less 5/12 comes to a hair under 0.25.
 */
const ROUNDING = 1e-9

/**
 * Tells whether one score beats another by a margin, whatever float rounding took off.
 *
 * @param difference - The one score less the other.
 * @param margin - The margin.
 * @returns True when it does.
 */
export function reaches(difference: number, margin: number): boolean {
  return difference >= margin - ROUNDING
}

/** A keep rule as `fixture.json` holds it. */
export const KEEP_RULE_SCHEMA = z.strictObject({
  baseline: z.string().min(1),
  margin: z.number().gt(0).max(1),
  tie: z
    .tuple([z.string().min(1), z.string().min(1)])
    .refine(([one, other]) => one !== other, 'two different conditions')
    .exactOptional(),
})
