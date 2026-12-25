import { mean } from './averages.ts'

/** What runs and judgements cost. */
export interface Spend {
  readonly runs: number
  /** Every judgement asked for, a failed one too. */
  readonly judgements: number
  /** Dollars, or null when no harness reported the cost of a run, or none of a judgement. */
  readonly usd: number | null
}

/** A cost in dollars; null or absent where the harness reported none. */
export type Usd = number | null | undefined

/** Each run's cost and each judgement's. */
export interface Costs {
  readonly runs: readonly Usd[]
  readonly judgements: readonly Usd[]
}

/**
 * Drops the costs no harness reported.
 *
 * @param costs - The costs.
 * @returns Those known.
 */
function known(costs: readonly Usd[]): number[] {
  return costs.filter((usd) => typeof usd === 'number')
}

/**
 * Prices a number of runs and judgements at the mean of those whose cost is known.
 *
 * @param costs - The costs to price by.
 * @param size - How many of each.
 * @returns The spend.
 */
export function priced(costs: Costs, size: Pick<Spend, 'runs' | 'judgements'>): Spend {
  const [runs, judgements] = [known(costs.runs), known(costs.judgements)]
  const usd =
    runs.length === 0 || judgements.length === 0
      ? null
      : size.runs * mean(runs) + size.judgements * mean(judgements)
  return { ...size, usd }
}
