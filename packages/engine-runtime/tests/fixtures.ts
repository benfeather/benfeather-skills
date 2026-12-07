// Test helpers: a scratch checkout, and a wait for a condition.
import { expect } from 'vitest'

export { checkout } from '../src/scratch-checkout.ts'

/**
 * Resolves once `ready` holds, polling, or fails after five seconds.
 * @param ready - Whether the condition holds.
 */
export async function until(ready: () => boolean): Promise<void> {
  // oxlint-disable-next-line eslint/no-await-in-loop -- a poll: each look follows the last
  for (let i = 0; i < 500 && !ready(); i++) await Bun.sleep(10)
  expect(ready()).toBe(true)
}
