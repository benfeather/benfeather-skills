import { freshLoad } from '@benfeather-skills/vitest-setup/fresh-load'
import { expect, it, vi } from 'vitest'

import { libcClock } from '../src/libc.ts'
import { onPlatform } from './platform.ts'

// This OS's libc, and its CLOCK_MONOTONIC's id.
const [library, monotonic] =
  process.platform === 'linux' ? ['libc.so.6', 1] : ['/usr/lib/libSystem.B.dylib', 6]

it("reads libc's clocks in milliseconds, and none it doesn't have", () => {
  const clock = libcClock(library)
  const first = clock?.(monotonic) ?? Number.NaN
  expect(clock?.(monotonic)).toBeGreaterThanOrEqual(first)
  expect(clock?.(99)).toBeNull()
  expect(libcClock('/nonexistent/libc.so')).toBeNull()
})

it("reads the machine's clocks on Linux once a process, and none elsewhere", async () => {
  const read = vi.fn<(id: number) => number | null>((id) => id * 10)
  vi.doMock('../src/libc.ts', () => ({ libcClock: () => read }))
  const linux = await freshLoad(() => import('../src/libc-clock.ts'))
  expect(await onPlatform('linux', () => linux.clockMs('monotonic'))).toBe(10)
  expect(linux.clockMs('boottime')).toBe(70)
  const darwin = await freshLoad(() => import('../src/libc-clock.ts'))
  expect(await onPlatform('darwin', () => darwin.clockMs('monotonic'))).toBeNull()
  vi.doUnmock('../src/libc.ts')
})
