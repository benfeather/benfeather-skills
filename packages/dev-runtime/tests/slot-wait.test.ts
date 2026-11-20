import { afterEach, expect, it, vi } from 'vitest'

import {
  Job,
  ToolError,
  poolStatus,
  repositoryPool,
  slotWaitVariable,
  takeSlots,
} from '../src/index.ts'
import { checkout, until } from './fixtures.ts'

const closing: (() => void)[] = []
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  for (const close of closing.splice(0)) close()
})

/** A checkout and its pool of `slots`, closed after the test, and what the waiters say. */
function setup(slots: number) {
  const made = checkout()
  closing.push(made.close)
  const said = vi.spyOn(console, 'error').mockImplementation(() => {})
  // Only the clock is faked: the queue's polls still sleep for real, as the time is stepped.
  vi.useFakeTimers({ toFake: ['Date'] })
  return {
    ws: made.ws,
    pool: repositoryPool(made.ws, { slots, source: 'engine.slots' }),
    notices: (operation: string) =>
      said.mock.calls.map((call) => String(call[0])).filter((m) => m.startsWith(`${operation}:`)),
  }
}

/** The seconds a notice says the launch will still wait. */
const secondsLeft = (notice: string | undefined): number =>
  Number(/up to (\d+) s more/u.exec(notice ?? '')?.[1])

const later = (ms: number) => {
  vi.setSystemTime(Date.now() + ms)
}

it('a launch still waiting names its holders again each minute, with less time left', async () => {
  const { ws, pool, notices } = setup(1)
  const held = await takeSlots(ws, 1, { pool, operation: 'verify' })
  const waiting = takeSlots(ws, 1, { pool, operation: 'periodic', waitMs: 600_000 })
  await until(() => notices('periodic').length === 1)
  later(61_000)
  await until(() => notices('periodic').length === 2)
  const [first, second] = notices('periodic')
  expect(second).toContain(`verify (pid ${String(process.pid)}, since`)
  expect(secondsLeft(second)).toBeLessThan(secondsLeft(first))
  held.release()
  ;(await waiting).release()
})

it('a launch says so again as soon as the holders change', async () => {
  const { ws, pool, notices } = setup(2)
  const bake = await takeSlots(ws, 1, { pool, operation: 'bake' })
  const render = await takeSlots(ws, 1, { pool, operation: 'render' })
  const waiting = takeSlots(ws, 2, { pool, operation: 'changing' })
  await until(() => notices('changing').length === 1)
  expect(notices('changing')[0]).toContain('render (')
  render.release()
  await until(() => notices('changing').length === 2)
  expect(notices('changing')[1]).toContain('bake (')
  expect(notices('changing')[1]).not.toContain('render (')
  bake.release()
  ;(await waiting).release()
})

it('a foreground launch fails RESOURCE_BUSY at its limit, naming the holders, and leaves the queue', async () => {
  const { ws, pool, notices } = setup(1)
  const held = await takeSlots(ws, 1, { pool, operation: 'scenario run' })
  const waiting = takeSlots(ws, 1, {
    pool,
    operation: 'bounded',
    env: { [slotWaitVariable]: '60' },
  })
  const outcome = (async () => {
    try {
      return await waiting
    } catch (error) {
      return error
    }
  })()
  await until(() => notices('bounded').length === 1)
  expect(secondsLeft(notices('bounded')[0])).toBeGreaterThan(0)
  later(61_000)
  const error = await outcome
  expect(error).toBeInstanceOf(ToolError)
  const { code, message } = error as ToolError
  expect(code).toBe('RESOURCE_BUSY')
  expect(message).toContain(`scenario run (pid ${String(process.pid)}, since`)
  expect(message).toContain(slotWaitVariable)
  expect(poolStatus(pool).waiting).toEqual([])
  held.release()
})

it('a launch inside a job waits its turn past the foreground limit', async () => {
  const { ws, pool, notices } = setup(1)
  const held = await takeSlots(ws, 1, { pool, operation: 'verify' })
  const job = new Job(ws, 'unbounded', {})
  const waiting = takeSlots(ws, 1, { pool, env: { GODOT_DEV_JOB_DIR: job.directory } })
  await until(() => notices('unbounded').length === 1)
  expect(notices('unbounded')[0]).toContain('however long')
  later(15 * 60_000)
  await until(() => notices('unbounded').length === 2)
  expect(poolStatus(pool).waiting).toHaveLength(1)
  held.release()
  ;(await waiting).release()
  job.finish('passed', null)
})
