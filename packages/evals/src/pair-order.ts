import type { StoredRun } from './read-runs.ts'

/**
 * How many orders each pair of runs is judged in: `both`, each run shown first once, so a
 * grader's preference for the first or second change cancels out within the pair; or `one`, half
 * the judgements, with the preference cancelling out across the pairs.
 */
export type Orders = 'both' | 'one'

/**
 * Finds a run's place among its condition's, by id, which starts with the time the run did.
 *
 * @param run - The run.
 * @param runs - Its cohort's runs.
 * @returns The place, from 0.
 */
function placeOf(run: StoredRun, runs: readonly StoredRun[]): number {
  const { condition } = run.record
  return runs.filter(({ id, record }) => record.condition === condition && id < run.id).length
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
  const isA = (run: T, other: T): boolean => {
    const evenSquare = (placeOf(run, runs) + placeOf(other, runs)) % 2 === 0
    return evenSquare === run.record.condition < other.record.condition
  }
  return runs.flatMap((run, index) =>
    runs.slice(index + 1).flatMap((other) => {
      if (other.record.condition === run.record.condition) return []
      if (orders === 'both') return [[run, other] as const, [other, run] as const]
      return [isA(run, other) ? ([run, other] as const) : ([other, run] as const)]
    }),
  )
}

/**
 * Pairs every two runs once, whatever their conditions, for judging one condition's runs against
 * each other. Of two runs in id order, the first is change A when an even number of runs lies
 * between them, so each run is change A as often as change B, to within one, and a later run moves
 * nothing.
 *
 * @param runs - The runs.
 * @returns The ordered pairs: change A, then change B.
 */
export function roundRobin<T extends Pick<StoredRun, 'id'>>(
  runs: readonly T[],
): (readonly [T, T])[] {
  const inOrder = runs.toSorted((a, b) => a.id.localeCompare(b.id))
  return inOrder.flatMap((run, place) =>
    inOrder
      .slice(place + 1)
      .map((other, between) =>
        between % 2 === 0 ? ([run, other] as const) : ([other, run] as const),
      ),
  )
}
