// macOS's available memory: vm_stat's free pages and the pages the OS reclaims on demand, read from
// output recorded on an Apple silicon Mac.
import { readFileSync } from 'node:fs'

import { expect, it } from 'vitest'

import { darwinAvailableBytes, vmStatAvailableBytes } from '../src/vm-stat.ts'

const recorded = readFileSync(new URL('fixtures/vm-stat-arm64.txt', import.meta.url), 'utf8')

/**
 * The count on the recorded output's line `Pages <name>:`.
 * @param name - The count's name.
 * @returns The page count.
 */
const pages = (name: string): number =>
  Number(new RegExp(`^Pages ${name}:\\s+(\\d+)`, 'mu').exec(recorded)?.[1])

it('counts free, inactive, purgeable and speculative pages at the page size', () => {
  const reclaimable = pages('free') + pages('inactive') + pages('purgeable') + pages('speculative')
  expect(vmStatAvailableBytes(recorded)).toBe(reclaimable * 16_384)
  expect(vmStatAvailableBytes(recorded)).toBeGreaterThan(pages('free') * 16_384)
})

it("scales with the Mac's page size", () => {
  const intel = recorded.replace('page size of 16384 bytes', 'page size of 4096 bytes')
  expect(vmStatAvailableBytes(intel)).toBe((vmStatAvailableBytes(recorded) ?? 0) / 4)
})

it.each([
  ['no page size', recorded.replace(/page size of \d+ bytes/u, '')],
  ['a count missing', recorded.replace(/^Pages inactive:.*$/mu, '')],
  ['nothing', ''],
])('reads nothing from output with %s', (_, output) => {
  expect(vmStatAvailableBytes(output)).toBeUndefined()
})

it('reads the available memory from what vm_stat prints, on any OS', () => {
  const fixture = new URL('fixtures/vm-stat-arm64.txt', import.meta.url).pathname
  expect(darwinAvailableBytes(['cat', fixture])).toBe(vmStatAvailableBytes(recorded))
})

it.skipIf(process.platform !== 'darwin')('reads this Mac through vm_stat', () => {
  expect(darwinAvailableBytes()).toBeGreaterThan(0)
})
