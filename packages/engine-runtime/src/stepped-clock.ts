// A stepped clock for the tools' suites: vitest's fake timers, with Bun.sleep routed onto them, so
// a test steps through minutes of polling without waiting on any of it.
import { vi } from 'vitest'

/**
 * Fakes the clock and timers, Bun.sleep included, until the returned restore runs. Create anything
 * that keeps a real interval (a Job) before calling it.
 * @returns Undoes the stepping.
 */
export function steppedClock(): () => void {
  vi.useFakeTimers()
  const sleep = vi.spyOn(Bun, 'sleep').mockImplementation(
    (milliseconds) =>
      new Promise((resolve) => {
        setTimeout(resolve, Number(milliseconds))
      }),
  )
  return () => {
    sleep.mockRestore()
    vi.useRealTimers()
  }
}
