// Test helpers: a scratch checkout, and a wait for a condition.
import { poolsRoot, type PoolPlace } from '../src/slot-pool.ts'

export { until } from '@benfeather-skills/vitest-setup/waits'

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
