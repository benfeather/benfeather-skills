import { mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, expect, it } from 'vitest'

import { sleptMs } from '../src/slept-ms.ts'
import { staleOnSight } from '../src/stale-on-sight.ts'

const made: string[] = []
afterEach(() => {
  for (const path of made.splice(0)) rmSync(path, { recursive: true, force: true })
})

/** A heartbeat file last touched `ageMs` ago. */
function beatFile(ageMs: number): string {
  const root = mkdtempSync(join(tmpdir(), 'stale-on-sight-'))
  made.push(root)
  const file = join(root, 'heartbeat')
  writeFileSync(file, '')
  const at = new Date(Date.now() - ageMs)
  utimesSync(file, at, at)
  return file
}

it('a heartbeat untouched for staleMs beyond all the time the machine slept reads stale at one look', () => {
  expect(staleOnSight(beatFile(10 * 60_000), () => 0)).toBe(true)
})

it('a heartbeat that went untouched only while the machine slept reads fresh', () => {
  expect(staleOnSight(beatFile(10 * 60_000), () => 10 * 60_000)).toBe(false)
})

it('a missing heartbeat, or a machine whose sleep is unknown, proves nothing', () => {
  expect(staleOnSight(join(tmpdir(), 'no-such-heartbeat'), () => 0)).toBe(false)
  expect(staleOnSight(beatFile(10 * 60_000), () => undefined)).toBe(false)
})

it("the machine's sleep since boot reads from its clocks on Linux", () => {
  expect(sleptMs()).toBeGreaterThanOrEqual(0)
})
