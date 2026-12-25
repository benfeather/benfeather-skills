/**
 * The arithmetic mean.
 *
 * @param values - At least one number.
 * @returns Their mean.
 */
export function mean(values: readonly number[]): number {
  return values.reduce((sum, value) => sum + value, 0) / values.length
}

/**
 * The middle value, or the mean of the two middle values.
 *
 * @param values - At least one number.
 * @returns The median.
 */
export function median(values: readonly number[]): number {
  const sorted = values.toSorted((a, b) => a - b)
  return mean(sorted.slice(Math.floor((sorted.length - 1) / 2), Math.floor(sorted.length / 2) + 1))
}

/**
 * The share of items that pass a test.
 *
 * @param items - The items.
 * @param test - The test.
 * @returns The share, or null for no items.
 */
export function share<T>(items: readonly T[], test: (item: T) => boolean): number | null {
  return items.length === 0 ? null : items.filter((item) => test(item)).length / items.length
}

/**
 * The value every item holds.
 *
 * @param values - The items' values.
 * @returns The value, or null when they differ or lack one.
 */
export function shared(values: readonly (number | undefined)[]): number | null {
  const [first] = values
  return first !== undefined && values.every((value) => value === first) ? first : null
}
