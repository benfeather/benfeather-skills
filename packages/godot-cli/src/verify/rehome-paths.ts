/**
 * The value with each string's mentions of the folder `from` turned to `to`, through arrays and
 * plain objects; other values as they are. It maps a result read in one tree onto another's paths.
 * @param value - The value.
 * @param from - Where it starts.
 * @param to - Where it ends.
 * @returns The value with each string's mentions of the folder `from` turned to `to`, through
 *   arrays and plain objects.
 */
export function rehomePaths(value: unknown, from: string, to: string): unknown {
  if (typeof value === 'string') return value.replaceAll(from, to)
  if (Array.isArray(value)) return value.map((item: unknown) => rehomePaths(item, from, to))
  if (
    typeof value === 'object' &&
    value !== null &&
    Object.getPrototypeOf(value) === Object.prototype
  )
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, rehomePaths(item, from, to)]),
    )
  return value
}
