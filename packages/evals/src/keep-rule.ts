import { z } from 'zod'

/**
 * When a condition's skills are kept: it passes at least as large a share of the fixture's
 * checks as the baseline, and the grader's verdicts between the two put it ahead by at least the
 * margin and by more than chance would.
 */
export interface KeepRule {
  /** The condition every other is measured against, such as `none`. */
  readonly baseline: string
  /** How far its mean score against the baseline, a win share from 0 to 1, must beat the baseline's. */
  readonly margin: number
  /** The highest p-value that counts as more than chance; {@link DEFAULT_ALPHA} when absent. */
  readonly alpha?: number
  /**
   * Two conditions settled against each other, such as a skill's rewrite and its current text:
   * one ahead by the margin and by more than chance wins, and the one with fewer words otherwise.
   */
  readonly tie?: readonly [string, string]
}

/**
 * The alpha of a rule that names none. It is applied where the rule is read, never written into
 * the rule, since a run's registration digests the rule as its fixture states it.
 */
export const DEFAULT_ALPHA = 0.05

/**
 * The alpha a rule holds its verdicts to.
 *
 * @param rule - The rule.
 * @returns Its own, or {@link DEFAULT_ALPHA}.
 */
export function alphaOf(rule: KeepRule): number {
  return rule.alpha ?? DEFAULT_ALPHA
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
  alpha: z.number().gt(0).lt(1).exactOptional(),
  tie: z
    .tuple([z.string().min(1), z.string().min(1)])
    .refine(([one, other]) => one !== other, 'two different conditions')
    .exactOptional(),
})
