// Independent child processes of one step (an image's tiles, a checker's files), run at once.
import { availableParallelism } from 'node:os'

/** How many processes one step runs at once: half the cores, as other steps and agents need some. */
export const processesAtOnce = Math.max(2, Math.floor(availableParallelism() / 2))

/**
 * Does `work` for every item, at most `limit` at once, and returns the results in the items' order.
 * After a failure it starts no more, waits for those under way, and throws the failure of the
 * earliest item that failed.
 * @param items - What to work on.
 * @param work - The work for one item.
 * @param limit - The most to have under way at once.
 * @returns Each item's result.
 */
export async function sideBySide<T, R>(
  items: readonly T[],
  work: (item: T, index: number) => Promise<R>,
  limit = processesAtOnce,
): Promise<R[]> {
  const results: R[] = []
  const failures = new Map<number, unknown>()
  const waiting = items.entries()
  const worker = async () => {
    for (const [index, item] of waiting) {
      try {
        // oxlint-disable-next-line eslint/no-await-in-loop -- each worker does one item at a time
        results[index] = await work(item, index)
      } catch (error) {
        failures.set(index, error)
      }
      if (failures.size > 0) return
    }
  }
  await Promise.all(Array.from({ length: limit }, () => worker()))
  const [first] = [...failures.keys()].toSorted((a, b) => a - b)
  if (first !== undefined) throw failures.get(first)
  return results
}
