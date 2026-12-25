import { predictCohort, type Prediction, runsToFind } from './cohort-size.ts'
import { fewestRuns } from './permutation-test.ts'
import type { SizedPilot } from './pilot-files.ts'
import type { VarianceSplit } from './run-variance.ts'

/** The cohort sizes a pilot predicts for, in runs per condition. */
const SIZES = [6, 8, 12, 16, 24, 36]

/** What cohorts of a piloted task can tell. */
export interface PilotSizes {
  /** What a cohort of each of a few sizes can tell; none when no variance was measured. */
  readonly sizes: readonly Prediction[]
  /**
   * The fewest runs per condition that find the margin four times in five at a two-sided 5%, and
   * that the keep rule can settle; null when no variance was measured.
   */
  readonly recommended: number | null
}

/**
 * Predicts cohorts from one condition's variance, taking the other condition's runs to vary as much.
 *
 * @param split - The condition's variance, or null when none was measured.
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

/** The size a cohort needs, by the pilots of its conditions. */
export interface SampleSize {
  /** Runs per condition. */
  readonly runs: number
  /** The condition whose pilot set it. */
  readonly condition: string
}

/**
 * Takes the largest size several pilots recommend, since a cohort must allow for the condition
 * whose runs vary most.
 *
 * @param pilots - The pilots of one fixture, model, effort and margin.
 * @returns The size, or null when none recommends one.
 */
export function sampleSize(
  pilots: readonly Pick<SizedPilot, 'condition' | 'recommended'>[],
): SampleSize | null {
  const sizes = pilots.flatMap(({ condition, recommended }) =>
    recommended === null ? [] : [{ runs: recommended, condition }],
  )
  return sizes.toSorted((one, other) => other.runs - one.runs)[0] ?? null
}
