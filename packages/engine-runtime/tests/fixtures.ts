// Test helpers: a scratch checkout, and a wait for a condition.
import { expect } from 'vitest'

import { poolsRoot, type PoolPlace } from '../src/slot-pool.ts'

export { checkout } from '../src/scratch-checkout.ts'

/**
 * This process's pools, with an engine pool of `slots` slots, as the machine's config would set it.
 * @param slots - The engine pool's size.
 * @returns The place.
 */
export const sized = (slots: number): PoolPlace => ({
  root: poolsRoot(),
  limits: { slots: { value: slots, source: 'slots in the test config' } },
})

/**
 * Resolves once `ready` holds, polling, or fails after five seconds.
 * @param ready - Whether the condition holds.
 */
export async function until(ready: () => boolean): Promise<void> {
  // oxlint-disable-next-line eslint/no-await-in-loop -- a poll: each look follows the last
  for (let i = 0; i < 500 && !ready(); i++) await Bun.sleep(10)
  expect(ready()).toBe(true)
}
