// When a wait looks again: at its event, its caller's word or a cancel, and with none of them on a
// timer. The clock is stepped, so with no step only an event ends a wait.
import { mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { changeOf, leaving, nextLook, type NextLook, type Watched } from '../src/next-look.ts'
import { until } from './fixtures.ts'

let folder: string
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'next-look-'))
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
})
afterEach(() => {
  vi.useRealTimers()
  rmSync(folder, { recursive: true, force: true })
})

/**
 * Asks for a wait's next look.
 * @param looks - The wait.
 * @param restMs - How long after a wake it looks.
 * @returns Whether it has come, as asked.
 */
function next(looks: NextLook, restMs = 0): () => boolean {
  let looked = false
  void (async () => {
    await looks.again(undefined, restMs)
    looked = true
  })()
  return () => looked
}

/**
 * Whether a wait on `watched` looks again, on a clock that stands still, as `act` is repeated: a
 * watch may miss what happens as it opens.
 * @param watched - What the wait watches.
 * @param act - What happens.
 * @returns True once it looks.
 */
async function looksAfter(watched: Watched, act: () => void): Promise<boolean> {
  using looks = nextLook({ slowestMs: 1000, watched: [watched] })
  const looked = next(looks)
  return await until(() => {
    act()
    return looked()
  })
}

it('a wait looks again when the file it watches changes, on a clock that stands still', async () => {
  const change = () => {
    writeFileSync(join(folder, 'job.json'), String(Math.random()))
  }
  expect(await looksAfter(changeOf(folder, 'job.json'), change)).toBe(true)
})

it('a wait for a record to leave looks again when one does', async () => {
  const record = join(folder, 'held.json')
  const leave = () => {
    writeFileSync(record, '')
    rmSync(record)
  }
  expect(await looksAfter(leaving(folder), leave)).toBe(true)
})

it("a wait for a record to leave sleeps through that record's beats and another's end", async () => {
  const [held, other] = [join(folder, 'held'), join(folder, 'other')]
  writeFileSync(held, '')
  using looks = nextLook({ slowestMs: 1000, watched: [leaving(folder, 'held')] })
  const looked = next(looks)
  // A second wait on the same folder shows the events have come.
  for (let n = 0; n < 3; n++) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- each round follows the last
    await looksAfter(leaving(folder, 'other'), () => {
      utimesSync(held, new Date(), new Date())
      writeFileSync(other, '')
      rmSync(other)
    })
  }
  expect(looked()).toBe(false)
})

it('a wait whose folder gives no watch looks again on its timer, later each time up to its slowest', async () => {
  using looks = nextLook({ slowestMs: 100, watched: [leaving(join(folder, 'missing'))] })
  const gaps: number[] = []
  for (let n = 0; n < 8; n++) {
    const looked = next(looks)
    let waited = 0
    for (; !looked(); waited++) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- the clock steps a millisecond at a time
      await vi.advanceTimersByTimeAsync(1)
    }
    gaps.push(waited)
  }
  expect(gaps).toEqual(gaps.toSorted((a, b) => a - b))
  expect(gaps[0]).toBeLessThan(gaps.at(-1)!)
  expect(gaps.at(-1)).toBe(100)
})

it('a wait looks again no later than it is told to, however long it has backed off', async () => {
  using looks = nextLook({ slowestMs: 60_000 })
  const looked: boolean[] = []
  for (let n = 0; n < 6; n++) {
    const again = looks.again(3)
    // oxlint-disable-next-line eslint/no-await-in-loop -- each look follows the last
    await vi.advanceTimersByTimeAsync(3)
    // oxlint-disable-next-line eslint/no-await-in-loop -- each look follows the last
    await again
    looked.push(true)
  }
  expect(looked).toHaveLength(6)
})

it('a wake between two looks brings the next forward, once', async () => {
  using looks = nextLook({ slowestMs: 1000 })
  looks.wake()
  await looks.again()
  const looked = next(looks)
  await vi.advanceTimersByTimeAsync(0)
  expect(looked()).toBe(false)
})

it('a wake waits out the rest asked for, so waiters on one lock look in turn', async () => {
  using looks = nextLook({ slowestMs: 1000 })
  // Past the short first looks, so the rest is what ends the wait.
  for (let n = 0; n < 8; n++) {
    looks.wake()
    // oxlint-disable-next-line eslint/no-await-in-loop -- each look follows the last
    await looks.again()
  }
  const looked = next(looks, 20)
  looks.wake()
  await vi.advanceTimersByTimeAsync(19)
  expect(looked()).toBe(false)
  await vi.advanceTimersByTimeAsync(1)
  expect(looked()).toBe(true)
})

it('a cancel ends the wait for the next look', async () => {
  const cancel = new AbortController()
  using looks = nextLook({ slowestMs: 1000, signal: cancel.signal })
  const again = looks.again()
  cancel.abort()
  await expect(again).resolves.toBeUndefined()
})
