import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, expect, it, vi } from 'vitest'

import {
  Job,
  ToolError,
  gpuPool,
  newOwner,
  poolStatus,
  releaseLock,
  repositoryPool,
  slotWaitVariable,
  takeLock,
  takeSlots,
} from '../src/index.ts'
import { checkout, until } from './fixtures.ts'

const closing: (() => void)[] = []
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  for (const close of closing.splice(0)) close()
})

/**
 * A checkout and its pool of `slots`, closed after the test, and what the waiters say; the clocks
 * faked unless `realClock`.
 */
function setup(slots: number, realClock = false) {
  const made = checkout()
  closing.push(made.close)
  const said = vi.spyOn(console, 'error').mockImplementation(() => {})
  // Only the clocks are faked: the queue's polls still sleep for real, as the time is stepped.
  if (!realClock) vi.useFakeTimers({ toFake: ['Date', 'performance'] })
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
  vi.advanceTimersByTime(ms)
}

/** What a promise settles to: its value, or the error it rejects with. */
const settled = async (promise: Promise<unknown>): Promise<unknown> => {
  try {
    return await promise
  } catch (error) {
    return error
  }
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

it('a queued launch is refused once its deadline passes, though the slots come free after it', async () => {
  const { ws, pool } = setup(1, true)
  const held = await takeSlots(ws, 1, { pool, operation: 'verify' })
  const start = performance.now()
  const waiting = settled(takeSlots(ws, 1, { pool, operation: 'short', waitMs: 10 }))
  setTimeout(() => {
    held.release()
  }, 100)
  const outcome = await waiting
  expect(outcome).toMatchObject({ code: 'RESOURCE_BUSY' })
  expect(performance.now() - start).toBeLessThan(200)
  expect(poolStatus(pool).waiting).toEqual([])
})

it('a launch waits for the admission lock no later than its deadline', async () => {
  const { ws, pool } = setup(1, true)
  const lock = join(pool.directory, 'lock')
  mkdirSync(pool.directory, { recursive: true })
  const owner = newOwner('stuck admission')
  expect(takeLock(lock, owner)).toBe(true)
  const start = performance.now()
  const outcome = await Promise.race([
    settled(takeSlots(ws, 1, { pool, operation: 'locked out', waitMs: 50 })),
    Bun.sleep(1000).then(() => 'still waiting'),
  ])
  releaseLock(lock, owner.token)
  expect(outcome).toMatchObject({ code: 'RESOURCE_BUSY' })
  expect((outcome as ToolError).message).toContain('stuck admission')
  expect(performance.now() - start).toBeLessThan(500)
})

it('each launch behind the same holder says it waits, however many the operation queues', async () => {
  const { ws, pool, notices } = setup(1)
  const held = await takeSlots(ws, 1, { pool, operation: 'verify' })
  const first = settled(takeSlots(ws, 1, { pool, operation: 'gate', waitMs: 0.2 }))
  await until(() => notices('gate').length === 1)
  later(1000)
  expect(await first).toMatchObject({ code: 'RESOURCE_BUSY' })
  const second = takeSlots(ws, 1, { pool, operation: 'gate', waitMs: 600_000 })
  await until(() => notices('gate').length === 2)
  held.release()
  ;(await second).release()
})

it("a job's wait notices go to its slot-wait log, and a GPU wait marks the job waiting for it", async () => {
  const { ws } = setup(1)
  const gpu = gpuPool()
  const held = await takeSlots(ws, gpu.size, { pool: gpu, operation: 'render run' })
  const job = new Job(ws, 'drawn', {})
  const waiting = takeSlots(ws, 1, { pool: gpu, env: { GODOT_DEV_JOB_DIR: job.directory } })
  const log = join(job.directory, 'logs', 'slot-wait.log')
  await until(() => existsSync(log))
  expect(readFileSync(log, 'utf8')).toContain('drawn: waiting its turn, however long, for the GPU')
  expect(job.record.waiting).toMatchObject({ slots: 0, gpu: true })
  expect(job.record.artifacts).toContain(log)
  held.release()
  ;(await waiting).release()
  expect(job.record.waiting).toBeUndefined()
  job.finish('passed', null)
})
