import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

import { beatRecord } from '../src/beat-record.ts'
import { heartbeatTiming } from '../src/heartbeat.ts'
import { isStale, newOwner, readOwner, releaseLock, takeLock } from '../src/index.ts'
import { elsewhere, staleLater } from './foreign-job.ts'

const made: string[] = []
afterEach(() => {
  for (const path of made.splice(0)) rmSync(path, { recursive: true, force: true })
})

/**
 * A lock directory held by an owner in another pid namespace, its owner.json `ageMs` old.
 * @param ageMs - How old its heartbeat is.
 * @returns The lock.
 */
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

it('a lock whose holder, in another pid namespace, stopped beating is stale once watched for staleMs', () => {
  const directory = foreignLock(10 * 60_000)
  expect(isStale(directory, readOwner(directory))).toBe(false)
  expect(staleLater(() => isStale(directory, readOwner(directory)))).toBe(true)
})

it('a lock whose holder, in another pid namespace, still beats is held', () => {
  const directory = foreignLock(0)
  expect(isStale(directory, readOwner(directory))).toBe(false)
})

/**
 * A lock taken here, its owner.json, and how many ms ago it was last touched.
 * @returns The heartbeat's file, and its age.
 */
function heldHere(): { file: string; ageMs: () => number } {
  const directory = join(mkdtempSync(join(tmpdir(), 'lock-heartbeat-')), 'lease')
  made.push(join(directory, '..'))
  expect(takeLock(directory, newOwner('engine run'))).toBe(true)
  const file = join(directory, 'owner.json')
  return { file, ageMs: () => Date.now() - statSync(file).mtimeMs }
}

/**
 * A lock directory not yet taken.
 * @returns The lock.
 */
function lockHere(): string {
  const directory = join(mkdtempSync(join(tmpdir(), 'lock-heartbeat-')), 'lease')
  made.push(join(directory, '..'))
  return directory
}

// One fake clock for every beat: the beat's interval outlives a test, so it must keep its clock.
describe('beating', () => {
  beforeAll(() => vi.useFakeTimers())
  afterAll(() => vi.useRealTimers())

  it('a lock held here keeps beating, so a process in another pid namespace sees it held', () => {
    const directory = join(mkdtempSync(join(tmpdir(), 'lock-heartbeat-')), 'lease')
    made.push(join(directory, '..'))
    expect(takeLock(directory, newOwner('engine run'))).toBe(true)
    // The holder as a process in another pid namespace reads it.
    const there = { ...newOwner(''), ...readOwner(directory), namespace: elsewhere }
    vi.advanceTimersByTime(10 * 60_000)
    expect(isStale(directory, there)).toBe(false)
  })

  it("a lock taken over by another holder no longer beats: the successor's owner.json shows its own life", () => {
    const { file, ageMs } = heldHere()
    writeFileSync(file, JSON.stringify(newOwner('engine run')))
    const long = new Date(Date.now() - 10 * 60_000)
    utimesSync(file, long, long)
    vi.advanceTimersByTime(60_000)
    expect(ageMs()).toBeGreaterThan(10 * 60_000)
  })

  it('a holder is told when its lock is taken from it, and not once it has given it up', () => {
    const [given, taken] = [lockHere(), lockHere()]
    const [first, second] = [newOwner('engine run'), newOwner('engine run')]
    const [firstLost, secondLost] = [vi.fn<() => void>(), vi.fn<() => void>()]
    expect(takeLock(given, first, firstLost)).toBe(true)
    releaseLock(given, first.token)
    expect(takeLock(taken, second, secondLost)).toBe(true)
    // Another process takes each lock: the one given up, and the one held.
    mkdirSync(given)
    for (const directory of [given, taken])
      writeFileSync(join(directory, 'owner.json'), JSON.stringify(newOwner('engine run')))
    vi.advanceTimersByTime(heartbeatTiming.beatMs)
    expect(firstLost).not.toHaveBeenCalled()
    expect(secondLost).toHaveBeenCalledOnce()
  })

  it('a holder whose beat keeps failing for staleMs is told its lock is lost', () => {
    const directory = lockHere()
    const lost = vi.fn<() => void>()
    expect(takeLock(directory, newOwner('engine run'), lost)).toBe(true)
    const file = join(directory, 'owner.json')
    chmodSync(file, 0o000)
    vi.advanceTimersByTime(heartbeatTiming.staleMs - heartbeatTiming.beatMs)
    expect(lost).not.toHaveBeenCalled()
    vi.advanceTimersByTime(2 * heartbeatTiming.beatMs)
    chmodSync(file, 0o644)
    expect(lost).toHaveBeenCalledOnce()
  })

  it('a beat that fails for a reason other than a missing lock keeps beating at the next one', () => {
    const { file, ageMs } = heldHere()
    chmodSync(file, 0o000)
    vi.advanceTimersByTime(10_000)
    chmodSync(file, 0o644)
    const long = new Date(Date.now() - 10 * 60_000)
    utimesSync(file, long, long)
    vi.advanceTimersByTime(10_000)
    expect(ageMs()).toBeLessThan(10_000)
  })

  it("a holder's notice that throws is reported, and doesn't stop the beat", () => {
    const directory = lockHere()
    expect(
      takeLock(directory, newOwner('engine run'), () => {
        throw new Error('notice failed')
      }),
    ).toBe(true)
    writeFileSync(join(directory, 'owner.json'), JSON.stringify(newOwner('engine run')))
    const reported = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      vi.advanceTimersByTime(heartbeatTiming.beatMs)
      expect(reported).toHaveBeenCalledWith(expect.stringContaining('notice failed'))
    } finally {
      reported.mockRestore()
    }
  })

  it("an earlier take's stop leaves the beat of the take that replaced it", () => {
    const directory = lockHere()
    mkdirSync(directory)
    const file = join(directory, 'owner.json')
    writeFileSync(file, 'second')
    const stopFirst = beatRecord(file, 'first')
    const stopSecond = beatRecord(file, 'second')
    stopFirst()
    const long = new Date(Date.now() - 10 * 60_000)
    utimesSync(file, long, long)
    vi.advanceTimersByTime(heartbeatTiming.beatMs)
    expect(Date.now() - statSync(file).mtimeMs).toBeLessThan(10 * 60_000)
    stopSecond()
  })
})
