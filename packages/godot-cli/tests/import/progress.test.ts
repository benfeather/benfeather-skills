// A running import has stalled once its log goes too long without a new progress line.
import { appendFileSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { followProgress } from '../../src/import/progress.ts'
import { useFixtures } from '../support/fixtures.ts'

const setup = useFixtures()
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
})
afterEach(() => {
  vi.useRealTimers()
})

const stallMs = 60_000

/**
 * An import's log and its progress, looked at once a second of a stepped clock.
 * @returns Writes to the log, and whether the import is stopped within some seconds, with what
 *   each writes first.
 */
function importing() {
  const log = join(setup({}).ws.root, 'import.log')
  const progress = followProgress(log, stallMs)
  const write = (text: string) => {
    appendFileSync(log, text)
  }
  const look = (afterMs: number) => {
    vi.setSystemTime(Date.now() + afterMs)
    const deadline = progress.deadline()
    expect(progress.stalled()).toBe(deadline !== undefined)
    return deadline !== undefined && deadline < Date.now()
  }
  const stopsWithin = (seconds: number, each: (second: number) => void = () => undefined) =>
    Array.from({ length: seconds }, (_, second) => second).some((second) => {
      each(second)
      return look(1000)
    })
  return { write, look, stopsWithin }
}

it('an import that keeps starting on new assets is never stopped, however long it runs', () => {
  const { write, stopsWithin } = importing()
  const stopped = stopsWithin(1000, (second) => {
    if (second % 50 === 0) write(`[  10% ] reimport | rock_${second}.glb\n`)
  })
  expect(stopped).toBe(false)
})

it('an import stuck on one asset is stopped, though Godot prints its line again each second', () => {
  const { write, stopsWithin } = importing()
  expect(
    stopsWithin(100, (second) => {
      // A look can come while Godot is halfway through the line.
      write(second % 2 === 0 ? '[  10% ] reimport | ro' : 'ck.glb\n[  10% ] reimport | rock.glb\n')
    }),
  ).toBe(true)
})

it('an import that prints nothing but errors is stopped', () => {
  const { stopsWithin, write } = importing()
  expect(
    stopsWithin(100, (second) => {
      write(`ERROR: Frame ${second} failed.\n`)
    }),
  ).toBe(true)
})

it('the time the machine sleeps, or the import queues, is not time without progress', () => {
  const { write, look, stopsWithin } = importing()
  expect(look(3_600_000)).toBe(false)
  write('[  10% ] reimport | rock.glb\n')
  expect(look(1000)).toBe(false)
  expect(look(3_600_000)).toBe(false)
  expect(stopsWithin(100)).toBe(true)
})
