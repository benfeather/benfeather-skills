import { predictCohort, type Prediction, runsToFind } from './cohort-size.ts'
import { fewestRuns } from './permutation-test.ts'
import type { VarianceSplit } from './run-variance.ts'

/** The cohort sizes a pilot predicts for, in runs per condition. */
const SIZES = [6, 8, 12, 16, 24, 36]

/** What cohorts of a piloted task can tell. */
export interface PilotSizes {
  /** What a cohort of each of a few sizes can tell; none without a variance. */
  readonly sizes: readonly Prediction[]
  /**
   * The fewest runs per condition that find the margin four times in five at a two-sided 5%, and
   * that the keep rule can settle; null without a variance.
   */
  readonly recommended: number | null
}

/**
 * Predicts cohorts from one condition's variance, taking the other condition's runs to vary as much.
 *
 * @param split - The condition's variance, or null.
 * @param margin - The margin to find.
 * @param alpha - The keep rule's alpha, which sets the fewest runs it can settle.
 * @returns What each of {@link SIZES} can tell, and the size to use.
 */
export function sizeCohorts(
  split: VarianceSplit | null,
  margin: number,
  alpha: number,
): PilotSizes {
  if (split === null) return { sizes: [], recommended: null }
  const variance = { conditions: [split.runs, split.runs], rest: split.rest } as const
  return {
    sizes: SIZES.map((runs) => predictCohort(variance, runs)),
    recommended: Math.max(fewestRuns(alpha), runsToFind(margin, variance)),
  }
}
