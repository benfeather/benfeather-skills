// The wait every suite polls with: it gives what it found, and names what never came.
import { expect, it } from 'vitest'

import { testLimitMs, until, waitLimitMs } from '../src/waits.ts'

it('gives what the probe finds once it finds it', async () => {
  let looks = 0
  const probe = () => {
    looks += 1
    return looks > 2 && 'here'
  }
  expect(await until(probe)).toBe('here')
})

it('names the probe that found nothing by its limit', async () => {
  await expect(until(() => undefined, 0)).rejects.toThrow(/Still not there.*undefined/u)
})

it('gives up on a wait before its test ends', () => {
  expect(waitLimitMs).toBeLessThan(testLimitMs)
})
