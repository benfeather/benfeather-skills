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
