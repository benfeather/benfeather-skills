import type * as Fs from 'node:fs'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { freshLoad } from '@benfeather-skills/vitest-setup/fresh-load'
import { expect, it, vi } from 'vitest'

import { bootIdAt, parseStamp } from '../src/beat-stamp.ts'
import { checkout } from './fixtures.ts'

it("reads the kernel's boot id, and none from a file that is missing or empty", () => {
  const { ws, close } = checkout()
  const id = join(ws.root, 'boot_id')
  writeFileSync(id, 'b1e5\n')
  expect(bootIdAt(id)).toBe('b1e5')
  writeFileSync(id, '\n')
  expect(bootIdAt(id)).toBeNull()
  expect(bootIdAt(join(ws.root, 'none'))).toBeNull()
  close()
})

it('a stamp is read from its text, and none from a bare touch or a torn write', () => {
  expect(parseStamp('{"boot":"b","monotonicMs":5}')).toEqual({ boot: 'b', monotonicMs: 5 })
  expect(parseStamp('null')).toBeUndefined()
  expect(parseStamp('{"boot":"b"}')).toBeUndefined()
  expect(parseStamp('{"bo')).toBeUndefined()
})

it("stamps a beat with this boot and CLOCK_MONOTONIC, and with nothing where they're unknown", async () => {
  for (const [boot, monotonic, text] of [
    ['b', 5, '{"boot":"b","monotonicMs":5}'],
    [null, 5, ''],
    ['b', null, ''],
  ] as const) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- each case loads the module afresh, which resets the last case's
    const { stampText } = await freshLoad(() => {
      vi.doMock('../src/libc-clock.ts', () => ({ clockMs: () => monotonic }))
      vi.doMock('node:fs', async (original) => ({
        ...(await original<typeof Fs>()),
        readFileSync: () => boot ?? '',
      }))
      return import('../src/beat-stamp.ts')
    })
    expect(stampText()).toBe(text)
  }
  vi.doUnmock('../src/libc-clock.ts')
  vi.doUnmock('node:fs')
})
