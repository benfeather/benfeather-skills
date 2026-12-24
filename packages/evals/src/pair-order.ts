import type { StoredRun } from './read-runs.ts'

/**
 * How many orders each pair of runs is judged in: `both`, each run shown first once, so a
 * grader's preference for the first or second change cancels out within the pair; or `one`, half
 * the judgements, with the preference cancelling out across the pairs.
 */
export type Orders = 'both' | 'one'

/**
 * Finds each run's place among its condition's, by id, which starts with the time the run did.
 *
 * @param runs - A cohort's runs.
 * @returns The place, from 0, by run id.
 */
function placesOf(runs: readonly StoredRun[]): ReadonlyMap<string, number> {
  const byCondition = Map.groupBy(runs, ({ record }) => record.condition)
  return new Map(
    [...byCondition.values()].flatMap((group) =>
      group
        .map(({ id }) => id)
        .toSorted()
        .map((id, place) => [id, place] as const),
    ),
  )
}

/**
 * Pairs every two runs of different conditions, each pair in the orders asked for. In one order,
 * the sides alternate like a chessboard over the two conditions' runs, so each run is change A
 * as often as change B, to within one. Which side a run gets rests on the ids of its own two
 * conditions' runs alone: a rerun, a later run or another condition moves nothing.
 *
 * @param runs - A cohort's runs.
 * @param orders - How many orders to give each pair.
 * @returns The ordered pairs: change A, then change B.
 */
export function crossPairs<T extends StoredRun>(
  runs: readonly T[],
  orders: Orders,
): (readonly [T, T])[] {
  const places = placesOf(runs)
  const isA = (run: T, other: T): boolean => {
    const place = (places.get(run.id) ?? 0) + (places.get(other.id) ?? 0)
    return (place % 2 === 0) === run.record.condition < other.record.condition
  }
  return runs.flatMap((run, index) =>
    runs.slice(index + 1).flatMap((other) => {
      if (other.record.condition === run.record.condition) return []
      if (orders === 'both') return [[run, other] as const, [other, run] as const]
      return [isA(run, other) ? ([run, other] as const) : ([other, run] as const)]
    }),
  )
}
