import { mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, expect, it } from 'vitest'

import { heartbeatTiming } from '../src/heartbeat.ts'
import { staleOnSight } from '../src/stale-on-sight.ts'

const made: string[] = []
afterEach(() => {
  for (const path of made.splice(0)) rmSync(path, { recursive: true, force: true })
})

/**
 * A heartbeat file holding `text`, last touched `ageMs` ago.
 * @param ageMs - How old it is.
 * @param text - Its text.
 * @returns Its path.
 */
function beatFile(ageMs: number, text = ''): string {
  const root = mkdtempSync(join(tmpdir(), 'stale-on-sight-'))
  made.push(root)
  const file = join(root, 'heartbeat')
  writeFileSync(file, text)
  const at = new Date(Date.now() - ageMs)
  utimesSync(file, at, at)
  return file
}

it('a heartbeat untouched for staleMs beyond all the time the machine slept reads stale at one look', () => {
  expect(staleOnSight(beatFile(10 * 60_000), { slept: () => 0 })).toBe(true)
})

it('a heartbeat that went untouched only while the machine slept reads fresh', () => {
  expect(staleOnSight(beatFile(10 * 60_000), { slept: () => 10 * 60_000 })).toBe(false)
})

it('a missing heartbeat, or a machine whose sleep is unknown, proves nothing', () => {
  expect(staleOnSight(join(tmpdir(), 'no-such-heartbeat'), { slept: () => 0 })).toBe(false)
  expect(staleOnSight(beatFile(10 * 60_000), { slept: () => null })).toBe(false)
})

/**
 * A beat stamped on this boot at monotonic time `monotonicMs`.
 * @param monotonicMs - The stamp's monotonic time.
 * @param boot - The stamp's boot.
 * @returns The stamp's text.
 */
const stamp = (monotonicMs: number, boot = 'this boot') => JSON.stringify({ boot, monotonicMs })
/**
 * The clocks of a reader on this boot at monotonic time `monotonicMs`.
 * @param monotonicMs - The reader's monotonic time.
 * @returns The reader's clock.
 */
const readerAt = (monotonicMs: number) => () => ({ boot: 'this boot', monotonicMs })

it('a stamped beat older than staleMs in monotonic time reads stale, however long the machine slept before it', () => {
  const file = beatFile(10 * 60_000, stamp(0))
  const clocks = { slept: () => 10 * 3_600_000, now: readerAt(10 * 60_000) }
  expect(staleOnSight(file, clocks)).toBe(true)
})

it('a stamped beat younger than staleMs in monotonic time reads fresh, however old its mtime', () => {
  const file = beatFile(10 * 60_000, stamp(0))
  expect(staleOnSight(file, { slept: () => 0, now: readerAt(heartbeatTiming.staleMs / 2) })).toBe(
    false,
  )
})

it('a beat stamped on another boot reads stale at once', () => {
  const file = beatFile(0, stamp(0, 'last boot'))
  expect(staleOnSight(file, { slept: () => 0, now: readerAt(0) })).toBe(true)
})

it("a stamp the reader can't match with clocks of its own falls back to its mtime less the sleep", () => {
  const file = beatFile(10 * 60_000, stamp(0))
  expect(staleOnSight(file, { slept: () => 10 * 60_000, now: () => null })).toBe(false)
  expect(
    staleOnSight(beatFile(10 * 60_000, '{"boot":1}'), { slept: () => 0, now: readerAt(0) }),
  ).toBe(true)
})

it("a heartbeat that can't be read, or read by this machine's own clocks, proves nothing at once", () => {
  expect(staleOnSight(tmpdir(), { slept: () => 0 })).toBe(false)
  expect(staleOnSight(beatFile(0))).toBe(false)
})
