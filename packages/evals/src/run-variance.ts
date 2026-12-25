import { mean } from './averages.ts'

/** What one judged pair of runs came to. */
export interface PairOutcome {
  readonly a: string
  readonly b: string
  /** Run `a`'s share of the pair: 1 for a win, 0.5 for a tie, 0 for a loss. */
  readonly points: number
}

/** How much of the variance of one condition's verdicts comes from where. */
export interface VarianceSplit {
  /** The variance of a run's effect: how far the runs differ from each other in quality. */
  readonly runs: number
  /** The variance left in one judgement: the pair, and the grader's own wavering. */
  readonly rest: number
}

/** The fewest runs whose verdicts can tell a run's effect from a judgement's wavering. */
export const MIN_SPLIT_RUNS = 3

/**
 * Adds up squares.
 *
 * @param values - The numbers to square.
 * @returns The sum of their squares.
 */
function sumOfSquares(values: readonly number[]): number {
  return values.reduce((sum, value) => sum + value ** 2, 0)
}

/**
 * Splits the variance of one condition's runs, each judged once against every other. An
 * outcome less ½ is modelled as run `a`'s effect less run `b`'s, plus what is left, and the
 * effects are fitted by least squares (Scheffé's paired comparisons): a run's is its row's sum over
 * the number of runs. With n runs, the effects have n − 1 degrees of freedom and the rest has
 * (n − 1)(n − 2) / 2.
 *
 * @param outcomes - One per pair of runs, every pair present.
 * @returns The split, a runs' part estimated below 0 being given as 0; or null for fewer than
 *   {@link MIN_SPLIT_RUNS} runs.
 */
export function splitVariance(outcomes: readonly PairOutcome[]): VarianceSplit | null {
  const rows = new Map<string, number[]>()
  for (const { a, b, points } of outcomes) {
    rows.set(a, [...(rows.get(a) ?? []), points - 0.5])
    rows.set(b, [...(rows.get(b) ?? []), 0.5 - points])
  }
  const count = rows.size
  if (count < MIN_SPLIT_RUNS) return null
  // A run's outcome against itself is ½, 0 once centred, so its row's mean is over n and not n − 1.
  const effects = [...rows.values()].map((row) => mean([...row, 0]))
  const explained = count * sumOfSquares(effects)
  const total = sumOfSquares(outcomes.map(({ points }) => points - 0.5))
  // Float rounding can leave a hair under 0 when the effects explain every outcome.
  const rest = Math.max(0, total - explained) / (((count - 1) * (count - 2)) / 2)
  return { runs: Math.max(0, (explained / (count - 1) - rest) / count), rest }
}
