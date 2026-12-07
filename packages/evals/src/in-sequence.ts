/**
 * Runs a step for each item, one at a time, so agents and checks never compete for the machine.
 *
 * @param items - The items.
 * @param step - The step.
 * @returns Each step's result, in order.
 */
export async function inSequence<T, R>(
  items: readonly T[],
  step: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = []
  for (const item of items) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- one agent or check at a time, by design
    results.push(await step(item))
  }
  return results
}
