/** Where the variance of a cohort's score comes from: each condition's runs, and each judged pair. */
export interface CohortVariance {
  /** The variance of a run's effect, under each of the two conditions. */
  readonly conditions: readonly [number, number]
  /** The variance left in one pair's outcome. */
  readonly rest: number
}

/** What a cohort of one size can tell. */
export interface Prediction {
  /** Runs per condition. */
  readonly runs: number
  /** The standard error of a condition's score, its share of the pairs. */
  readonly standardError: number
  /** The smallest margin, one score less the other, that it finds as often as {@link QUANTILES} says. */
  readonly margin: number
}

/**
 * How many standard errors from 0 a true difference must lie to be found four times in five at a
 * two-sided 5%: the normal quantiles 1.96 and 0.84.
 */
const QUANTILES = 1.96 + 0.84

/** Standard errors of a score in a margin found: the two scores sum to 1, so a margin moves twice as far as either. */
const ERRORS_PER_MARGIN = 2 * QUANTILES

/** How far over a whole number of runs float rounding may put a size that is exactly that number. */
const ROUNDING = 1e-9

/**
 * Predicts what a cohort of two conditions can tell, each run of one judged against each of the other.
 *
 * @param variance - Where its score's variance comes from.
 * @param runs - Runs per condition.
 * @returns Its score's standard error, and the margin it finds.
 */
export function predictCohort(variance: CohortVariance, runs: number): Prediction {
  const [one, other] = variance.conditions
  const standardError = Math.sqrt((one + other) / runs + variance.rest / runs ** 2)
  return { runs, standardError, margin: ERRORS_PER_MARGIN * standardError }
}

/**
 * Finds the smallest cohort whose {@link predictCohort} margin is no more than the one asked for.
 *
 * @param margin - The margin to find, over 0.
 * @param variance - Where a cohort's variance comes from.
 * @returns Runs per condition, at least 1.
 */
export function runsToFind(margin: number, variance: CohortVariance): number {
  const [one, other] = variance.conditions
  // The largest variance a score may have; runs² × it = runs × (one + other) + rest gives the size.
  const allowed = (margin / ERRORS_PER_MARGIN) ** 2
  const both = one + other
  const exact = (both + Math.sqrt(both ** 2 + 4 * allowed * variance.rest)) / (2 * allowed)
  return Math.max(1, Math.ceil(exact - ROUNDING))
}
