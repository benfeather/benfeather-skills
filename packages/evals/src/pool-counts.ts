import { type CountComparison, compareStrata } from './compare-counts.ts'

/** One behaviour counted in two conditions' runs over several fixtures. It settles nothing. */
export interface PooledCount extends CountComparison {
  /** The fixtures that count it. */
  readonly fixtures: readonly string[]
}

/** A fixture's behaviour counts for the pooled condition and its baseline. */
export interface FixtureCounts {
  readonly fixture: string
  readonly counts: readonly CountComparison[]
}

/**
 * Pools fixtures' behaviour counts: those of one name, with the same way better, are one
 * behaviour. Its runs are added up, and each fixture is compared within itself, so a difference
 * that lies between the fixtures puts neither condition ahead.
 *
 * @param from - Each fixture's counts.
 * @returns The pooled counts, in the order first declared.
 */
export function poolCounts(from: readonly FixtureCounts[]): PooledCount[] {
  const each = from.flatMap(({ fixture, counts }) => counts.map((count) => ({ fixture, count })))
  return each.flatMap((first) => {
    const { name, better } = first.count
    const alike = each.filter(({ count }) => count.name === name && count.better === better)
    if (alike[0] !== first) return []
    const compared = compareStrata(
      first.count,
      alike.map(({ count }) => count.pair),
    )
    return [{ ...compared, fixtures: alike.map(({ fixture }) => fixture) }]
  })
}
