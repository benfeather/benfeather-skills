// The watch on a software-drawn copy's log: it waits for a verdict, then stops either way.
import { appendFileSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { type Stall, softwareStall } from '../../src/scenario/stall.ts'
import { watchStall } from '../../src/scenario/watch-stall.ts'

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

it('a hitch line that gives no time still counts toward a stall', () => {
  const lines = ['Scenario: a hitch of 45000 ms', 'Scenario: a hitch of 45000 ms'].join('\n')
  expect(softwareStall(lines)).toMatchObject({ kind: 'frame', ms: 45_000 })
})

it('the watch waits out a log that says nothing yet, and ends at a first step without a stall', () => {
  const log = join(mkdtempSync(join(tmpdir(), 'stall-watch-')), 'host.log')
  writeFileSync(log, 'Godot Engine v4.7\n')
  const stalls: Stall[] = []
  const stop = watchStall(log, (stall) => {
    stalls.push(stall)
  })
  vi.advanceTimersByTime(600)
  appendFileSync(log, 'Scenario: arrival, at 3.0 s\n')
  vi.advanceTimersByTime(600)
  appendFileSync(log, 'Scenario: a hitch of 90000 ms, at 9.0 s\nScenario: a hitch of 90000 ms\n')
  vi.advanceTimersByTime(600)
  stop()
  expect(stalls).toEqual([])
})
