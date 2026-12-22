import { ToolError } from '@benfeather-skills/engine-runtime'

/**
 * The value, or an `INTERNAL_ERROR` naming what was missing when an invariant the types cannot show
 * does not hold.
 * @param value - The value.
 * @param what - What it is, as a message names it.
 * @returns The value.
 */
export function present<T>(value: T | null | undefined, what: string): T {
  if (value === undefined || value === null) {
    throw new ToolError('INTERNAL_ERROR', `Expected ${what}, but it was missing.`)
  }
  return value
}

/**
 * A list's entry at an index the caller knows is in range, or an `INTERNAL_ERROR` when it is not.
 * @param list - The list or typed array.
 * @param index - The index.
 * @returns The entry.
 */
export const valueAt = <T>(list: ArrayLike<T>, index: number): T =>
  // Read for every pixel of a picture, so the message is built only for a failure.
  list[index] ?? present(list[index], `entry ${index}`)
