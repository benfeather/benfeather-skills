import { existsSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, expect, it } from 'vitest'

import { heartbeatWatches } from '../src/heartbeat-watches.ts'
import { heartbeatTiming } from '../src/heartbeat.ts'
import { reapRecord } from '../src/reap-record.ts'
import { staleHeartbeat } from '../src/stale-heartbeat.ts'

const made: string[] = []
afterEach(() => {
  for (const path of made.splice(0)) rmSync(path, { recursive: true, force: true })
})

/**
 * A heartbeat file last touched `ageMs` ago by the wall clock.
 * @param ageMs - How old it is.
 * @returns Its path.
 */
function beatFile(ageMs: number): string {
  const directory = mkdtempSync(join(tmpdir(), 'stale-heartbeat-'))
  made.push(directory)
  const file = join(directory, 'beat')
  writeFileSync(file, '')
  touch(file, ageMs)
  return file
}

function touch(file: string, ageMs: number): void {
  const at = new Date(Date.now() - ageMs)
  utimesSync(file, at, at)
}

/**
 * A performance.now reading staleMs and a little longer ago.
 * @returns The time.
 */
const longAgo = () => performance.now() - heartbeatTiming.staleMs - 1

it('a heartbeat old by the wall clock is not stale at first sight: a suspend stops its beat too', () => {
  expect(staleHeartbeat(beatFile(10 * 60_000))).toBe(false)
})

it('a heartbeat watched unchanged for staleMs is stale, however fresh the wall clock says it is', () => {
  const file = beatFile(0)
  expect(staleHeartbeat(file, longAgo())).toBe(false)
  expect(staleHeartbeat(file)).toBe(true)
})

it('a beat while it is watched starts the watch again', () => {
  const file = beatFile(10 * 60_000)
  expect(staleHeartbeat(file, longAgo())).toBe(false)
  touch(file, 9 * 60_000)
  expect(staleHeartbeat(file)).toBe(false)
})

it('a heartbeat whose record is reaped here is watched no more', () => {
  const file = beatFile(0)
  staleHeartbeat(file)
  expect(heartbeatWatches.has(file)).toBe(true)
  reapRecord(file)
  expect(existsSync(file)).toBe(false)
  expect(heartbeatWatches.has(file)).toBe(false)
})
