// Test helpers: a scratch checkout, and a wait for a condition.
import { expect } from 'vitest'

export { checkout } from '../src/scratch-checkout.ts'

/** Resolves once `ready` holds, polling, or fails after five seconds. */
export async function until(ready: () => boolean): Promise<void> {
  for (let i = 0; i < 500 && !ready(); i++) await Bun.sleep(10)
  expect(ready()).toBe(true)
}
