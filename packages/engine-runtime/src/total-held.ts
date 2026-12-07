import { holds } from './holds.ts'
import type { SlotHolder } from './slot-holder.ts'

/**
 * How many slots the records hold together, of a pool of `size`.
 * @param list - The holders.
 * @param size - The pool's size.
 * @returns The amount held.
 */
export const totalHeld = (list: readonly SlotHolder[], size: number): number =>
  list.reduce((total, r) => total + holds(r, size), 0)
