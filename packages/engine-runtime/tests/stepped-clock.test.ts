import { expect, it, vi } from 'vitest'

import { steppedClock } from '../src/stepped-clock.ts'

it('steps Bun.sleep on fake timers, and restores the real clock', async () => {
  const restore = steppedClock()
  const sleeping = Bun.sleep(60_000)
  const woke = vi.fn<() => void>()
  void (async () => {
    await sleeping
    woke()
  })()
  await vi.advanceTimersByTimeAsync(59_999)
  expect(woke).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1)
  expect(woke).toHaveBeenCalled()
  restore()
  expect(vi.isFakeTimers()).toBe(false)
})
