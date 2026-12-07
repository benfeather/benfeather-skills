import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, assert, expect, it, vi } from 'vitest'

import {
  Job,
  ToolError,
  newOwner,
  poolStatus,
  releaseLock,
  repositoryPool,
  slotWaitVariable,
  takeLock,
  type Caller,
  type Workspace,
} from '../src/index.ts'
import { caller, headless, hold, rootRun, type CallRun, type Holding } from './admission-support.ts'
import { checkout, sized, until } from './fixtures.ts'

const closing: (() => void)[] = []
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  for (const close of closing.splice(0)) close()
})

/**
 * A checkout and its pool of `slots`, closed after the test, and what the waiters say; the clocks
 * faked unless `realClock`.
 * @param slots - The pool's size.
 * @param realClock - Whether it keeps the real clock.
 * @returns The checkout, its pool, and the notices each operation was given.
 */
function setup(slots: number, realClock = false) {
  const made = checkout()
  closing.push(made.close)
  const said = vi.spyOn(console, 'error').mockImplementation(() => {})
  // Only the clocks are faked: the queue's polls still sleep for real, as the time is stepped.
  if (!realClock) vi.useFakeTimers({ toFake: ['Date', 'performance'] })
  return {
    ws: made.ws,
    pool: repositoryPool(made.ws, sized(slots)),
    notices: (operation: string) =>
      said.mock.calls.map((call) => String(call[0])).filter((m) => m.startsWith(`${operation}:`)),
  }
}

/**
 * A root caller of a pool of `slots`, waiting `waitMs` (else as its environment says).
 * @param slots - The pool's size.
 * @param waitMs - Its wait's limit, if any.
 * @param env - The rest of its environment.
 * @returns The caller.
 */
const root = (
  slots: number,
  waitMs: number | undefined,
  env: Readonly<Record<string, string>> = {},
): Caller => ({
  ...caller({ rest: { waitMs } }),
  env: {
    ENGINE_RUNTIME_SLOTS: String(slots),
    ENGINE_RUNTIME_GPU_SLOTS: '2',
    ENGINE_RUNTIME_MEMORY_BUDGET_GB: '8',
    ...env,
  },
})

/**
 * `operation`'s run of `count` engines in a pool of `slots`, waiting `waitMs`.
 * @param operation - The run's operation.
 * @param count - How many engines.
 * @param inside - The caller.
 * @returns The run.
 */
const engines = (operation: string, count: number, inside: Caller): CallRun =>
  rootRun(
    operation,
    Array.from({ length: count }, () => headless()),
    inside,
  )

/**
 * Holds `run` in `ws` once granted.
 * @param ws - The checkout.
 * @param run - The run.
 * @returns The holding, granted.
 */
async function held(ws: Workspace, run: CallRun): Promise<Holding> {
  const holding = hold(ws, run)
  await holding.ready
  return holding
}

/**
 * The seconds a notice says the launch will still wait.
 * @param notice - The notice.
 * @returns The seconds.
 */
const secondsLeft = (notice: string | undefined): number =>
  Number(/up to (\d+) s more/u.exec(notice ?? '')?.[1])

const later = (ms: number): void => {
  vi.advanceTimersByTime(ms)
}

/**
 * What a promise settles to: its value, or the error it rejects with.
 * @param promise - The promise.
 * @returns What it settled with.
 */
const settled = async (promise: Promise<unknown>): Promise<unknown> => {
  try {
    return await promise
  } catch (error) {
    return error
  }
}

it('a launch still waiting names its holders again each minute, with less time left', async () => {
  const { ws, notices } = setup(1)
  const verify = await held(ws, engines('verify', 1, root(1, 0)))
  const waiting = hold(ws, engines('periodic', 1, root(1, 600_000)))
  await until(() => notices('periodic').length === 1)
  later(61_000)
  await until(() => notices('periodic').length === 2)
  const [first, second] = notices('periodic')
  expect(second).toContain(`verify (pid ${String(process.pid)}, since`)
  expect(secondsLeft(second)).toBeLessThan(secondsLeft(first))
  await verify.release()
  await waiting.ready
  await waiting.release()
})

it('a launch says so again as soon as the holders change', async () => {
  const { ws, notices } = setup(2)
  const bake = await held(ws, engines('bake', 1, root(2, 0)))
  const render = await held(ws, engines('render', 1, root(2, 0)))
  const waiting = hold(ws, engines('changing', 2, root(2, 600_000)))
  await until(() => notices('changing').length === 1)
  expect(notices('changing')[0]).toContain('render (')
  await render.release()
  await until(() => notices('changing').length === 2)
  expect(notices('changing')[1]).toContain('bake (')
  expect(notices('changing')[1]).not.toContain('render (')
  await bake.release()
  await waiting.ready
  await waiting.release()
})

it('a foreground launch fails RESOURCE_BUSY at its limit, naming the holders, and leaves the queue', async () => {
  const { ws, pool, notices } = setup(1)
  const scenario = await held(ws, engines('scenario run', 1, root(1, 0)))
  const outcome = settled(
    hold(ws, engines('bounded', 1, root(1, undefined, { [slotWaitVariable]: '60' }))).ready,
  )
  await until(() => notices('bounded').length === 1)
  expect(secondsLeft(notices('bounded')[0])).toBeGreaterThan(0)
  later(61_000)
  const error = await outcome
  assert(error instanceof ToolError)
  const { code, message } = error
  expect(code).toBe('RESOURCE_BUSY')
  expect(message).toContain(`scenario run (pid ${String(process.pid)}, since`)
  expect(message).toContain(slotWaitVariable)
  expect(message).toContain('job start')
  expect(poolStatus(pool).waiting).toEqual([])
  await scenario.release()
})

/**
 * A pool of one slot held by `first`, with `second` queued behind it, then `third` waiting
 * `waitMs`.
 * @param waitMs - The third's wait's limit.
 * @returns The queue's notices, its second and third waiters, the third's outcome, and what moves the queue.
 */
async function queueOfThree(waitMs: number) {
  const made = setup(1)
  const first = await held(made.ws, engines('first', 1, root(1, 0)))
  const second = hold(made.ws, engines('second', 1, root(1, 600_000)))
  await until(() => made.notices('second').length === 1)
  const third = hold(made.ws, engines('third', 1, root(1, waitMs)))
  const outcome = settled(third.ready)
  await until(() => made.notices('third').length === 1)
  /** Hands the slot from `first` to `second`, once `third` has seen it move. */
  const move = async (): Promise<void> => {
    await first.release()
    await second.ready
    await until(() => made.notices('third').length === 2)
  }
  return { ...made, second, third, outcome, move }
}

it('a foreground launch keeps its place past its wait while the queue ahead of it moves', async () => {
  const { notices, second, third, outcome, move } = await queueOfThree(60_000)
  expect(notices('third')[0]).toContain('job start')
  later(50_000)
  await move()
  later(50_000)
  await second.release()
  expect(await outcome).not.toBeInstanceOf(ToolError)
  await third.release()
})

it('a foreground launch whose queue keeps moving gives up at its cap, naming job start', async () => {
  const { pool, notices, second, outcome, move } = await queueOfThree(200_000)
  later(150_000)
  await move()
  expect(notices('third')[0]).toMatch(/longer while the queue moves \(\d+ s at most\)/u)
  later(151_000)
  const error = await outcome
  expect(error).toMatchObject({ code: 'RESOURCE_BUSY' })
  expect(error).toHaveProperty('message', expect.stringContaining('however the queue moves'))
  expect(error).toHaveProperty('message', expect.stringContaining('job start'))
  expect(poolStatus(pool).waiting).toEqual([])
  await second.release()
})

it('a launch inside a job waits its turn past the foreground limit', async () => {
  const { ws, pool, notices } = setup(1)
  const verify = await held(ws, engines('verify', 1, root(1, 0)))
  const job = new Job(ws, 'unbounded', {})
  const inJob = root(1, undefined, { ENGINE_RUNTIME_JOB_DIR: job.directory })
  const waiting = hold(ws, engines('unbounded', 1, inJob))
  await until(() => notices('unbounded').length === 1)
  expect(notices('unbounded')[0]).toContain('however long')
  later(15 * 60_000)
  await until(() => notices('unbounded').length === 2)
  expect(poolStatus(pool).waiting).toHaveLength(1)
  await verify.release()
  await waiting.ready
  await waiting.release()
  job.finish('passed', null)
})

it('a queued launch is refused once its deadline passes, though the slots come free after it', async () => {
  const { ws, pool } = setup(1, true)
  const verify = await held(ws, engines('verify', 1, root(1, 0)))
  const start = performance.now()
  const waiting = settled(hold(ws, engines('short', 1, root(1, 10))).ready)
  setTimeout(() => {
    void verify.release()
  }, 100)
  const outcome = await waiting
  expect(outcome).toMatchObject({ code: 'RESOURCE_BUSY' })
  expect(performance.now() - start).toBeLessThan(200)
  expect(poolStatus(pool).waiting).toEqual([])
  await verify.release()
})

it('a launch waits for the admission lock no later than its deadline', async () => {
  const { ws, pool } = setup(1, true)
  const lock = join(pool.directory, 'lock')
  mkdirSync(pool.directory, { recursive: true })
  const owner = newOwner('stuck admission')
  expect(takeLock(lock, owner)).toBe(true)
  const start = performance.now()
  const outcome = await Promise.race([
    settled(hold(ws, engines('locked out', 1, root(1, 50))).ready),
    (async () => {
      await Bun.sleep(1000)
      return 'still waiting'
    })(),
  ])
  releaseLock(lock, owner.token)
  expect(outcome).toMatchObject({ code: 'RESOURCE_BUSY' })
  expect(outcome).toHaveProperty('message', expect.stringContaining('stuck admission'))
  expect(performance.now() - start).toBeLessThan(500)
})

it('each launch behind the same holder says it waits, however many the operation queues', async () => {
  const { ws, notices } = setup(1)
  const verify = await held(ws, engines('verify', 1, root(1, 0)))
  const first = settled(hold(ws, engines('gate', 1, root(1, 0.2))).ready)
  await until(() => notices('gate').length === 1)
  later(1000)
  expect(await first).toMatchObject({ code: 'RESOURCE_BUSY' })
  const second = hold(ws, engines('gate', 1, root(1, 600_000)))
  await until(() => notices('gate').length === 2)
  await verify.release()
  await second.ready
  await second.release()
})

it("a job's wait notices go to its slot-wait log, and a GPU wait marks the job waiting for it", async () => {
  const { ws } = setup(1)
  const gpuTurn = (operation: string, inside: Caller, timed: boolean): CallRun => ({
    ...rootRun(operation, [], inside),
    render: 'gpu',
    timed,
  })
  const render = await held(ws, gpuTurn('render run', root(1, 0), true))
  const job = new Job(ws, 'drawn', {})
  const waiting = hold(
    ws,
    gpuTurn('drawn', root(1, undefined, { ENGINE_RUNTIME_JOB_DIR: job.directory }), false),
  )
  const log = join(job.directory, 'logs', 'slot-wait.log')
  await until(() => existsSync(log))
  expect(readFileSync(log, 'utf8')).toContain('drawn: waiting its turn, however long, for the GPU')
  expect(job.record.waiting).toMatchObject({ slots: 0, gpu: true })
  expect(job.record.artifacts).toContain(log)
  await render.release()
  await waiting.ready
  await waiting.release()
  expect(job.record.waiting).toBeUndefined()
  job.finish('passed', null)
})
