import { expect, it, vi } from 'vitest'

import { clockMs } from '../src/libc-clock.ts'
import { sleptMs } from '../src/slept-ms.ts'

// The clocks are libc's: here they read as each test sets them.
vi.mock('../src/libc-clock.ts', () => ({ clockMs: vi.fn<typeof clockMs>() }))

it('the machine has slept for the time CLOCK_BOOTTIME ran past CLOCK_MONOTONIC, never less than none', () => {
  vi.mocked(clockMs).mockImplementation((which) => (which === 'boottime' ? 150 : 100))
  expect(sleptMs()).toBe(50)
  vi.mocked(clockMs).mockImplementation((which) => (which === 'boottime' ? 90 : 100))
  expect(sleptMs()).toBe(0)
})

it('its sleep is unknown where either clock is', () => {
  vi.mocked(clockMs).mockImplementation((which) => (which === 'boottime' ? null : 100))
  expect(sleptMs()).toBeNull()
  vi.mocked(clockMs).mockReturnValue(null)
  expect(sleptMs()).toBeNull()
})
