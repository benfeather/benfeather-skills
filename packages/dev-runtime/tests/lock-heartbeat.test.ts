import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, expect, it, vi } from 'vitest'

import { isStale, newOwner, readOwner, takeLock } from '../src/index.ts'
import { elsewhere } from './foreign-job.ts'

const made: string[] = []
afterEach(() => {
  vi.useRealTimers()
  for (const path of made.splice(0)) rmSync(path, { recursive: true, force: true })
})

/** A lock directory held by an owner in another pid namespace, its owner.json `ageMs` old. */
function foreignLock(ageMs: number): string {
  const directory = join(mkdtempSync(join(tmpdir(), 'lock-heartbeat-')), 'lease')
  made.push(join(directory, '..'))
  mkdirSync(directory)
  const file = join(directory, 'owner.json')
  writeFileSync(file, JSON.stringify({ ...newOwner('engine run'), namespace: elsewhere }))
  const at = new Date(Date.now() - ageMs)
  utimesSync(file, at, at)
  return directory
}

it('a lock whose holder, in another pid namespace, stopped beating is stale', () => {
  const directory = foreignLock(10 * 60_000)
  expect(isStale(directory, readOwner(directory))).toBe(true)
})

it('a lock whose holder, in another pid namespace, still beats is held', () => {
  const directory = foreignLock(0)
  expect(isStale(directory, readOwner(directory))).toBe(false)
})

it('a lock held here keeps beating, so a process in another pid namespace sees it held', () => {
  vi.useFakeTimers()
  const directory = join(mkdtempSync(join(tmpdir(), 'lock-heartbeat-')), 'lease')
  made.push(join(directory, '..'))
  expect(takeLock(directory, newOwner('engine run'))).toBe(true)
  // The holder as a process in another pid namespace reads it.
  const there = { ...newOwner(''), ...readOwner(directory), namespace: elsewhere }
  vi.advanceTimersByTime(10 * 60_000)
  expect(isStale(directory, there)).toBe(false)
})
