import { mean } from './averages.ts'

/** What runs and judgements cost. */
export interface Spend {
  readonly runs: number
  /** Every judgement asked for, a failed one too. */
  readonly judgements: number
  /** Dollars, or null when it counts runs or judgements and no harness reported any one's cost. */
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
 * Prices a number of one kind at the mean of those whose cost is known.
 *
 * @param costs - The costs to price by.
 * @param count - How many.
 * @returns Their cost, nothing for none, or null when no cost is known.
 */
function atMean(costs: readonly Usd[], count: number): number | null {
  if (count === 0) return 0
  const each = known(costs)
  return each.length === 0 ? null : count * mean(each)
}

/**
 * Prices a number of runs and judgements at the mean of those whose cost is known.
 *
 * @param costs - The costs to price by.
 * @param size - How many of each.
 * @returns The spend.
 */
export function priced(costs: Costs, size: Pick<Spend, 'runs' | 'judgements'>): Spend {
  const runs = atMean(costs.runs, size.runs)
  const judgements = atMean(costs.judgements, size.judgements)
  return { ...size, usd: runs === null || judgements === null ? null : runs + judgements }
}
