// The memory floor's wait as admission takes it: a dip waits, bounded and cancellable, with its job
// marked waiting; a floor over the machine's RAM fails at once.
import { afterEach, expect, it, vi } from 'vitest'

import {
  admit,
  describeWait,
  Job,
  jobVariable,
  repositoryPool,
  type Admission,
  type Caller,
  type Workspace,
} from '../src/index.ts'
import { fakeMachine } from '../src/testing.ts'
import { caller, headless, pools, rootRun } from './admission-support.ts'
import { checkout } from './fixtures.ts'

const closing: (() => void)[] = []
afterEach(() => {
  vi.restoreAllMocks()
  for (const close of closing.splice(0)) close()
})

const floor = {
  floorGB: 4,
  setting: 'engine.memoryFloorGB in godot-cli.json',
  advice: 'See doctor.',
}

/**
 * A job in a fresh checkout, finished after the test.
 * @returns The job.
 */
function aJob() {
  const made = checkout()
  closing.push(made.close)
  const job = new Job(made.ws, 'test', {})
  closing.push(() => {
    job.finish('passed', null)
  })
  return { ws: made.ws, job, env: { [jobVariable]: job.directory } }
}

/**
 * A root caller in `env` with `floor`, on a 32 GB machine whose available memory reads `readings`
 * in GB, one a sleep, the last held; its clock moves only as it sleeps, and `onSleep` sees each.
 * @param env - The caller's environment.
 * @param readings - The memory available, one reading a look.
 * @param options - The wait's limit, what each sleep does and the floor.
 * @returns The caller, and how long it has slept.
 */
function onMachine(
  env: Readonly<Record<string, string>>,
  readings: readonly number[],
  options: Readonly<{ waitMs?: number; onSleep?: () => void; floorGB?: number }> = {},
): { root: Caller; slept: () => number } {
  const { onSleep } = options
  const machine = fakeMachine({
    pools: pools(),
    availableGB: readings,
    ...(onSleep === undefined ? {} : { onSleep }),
  })
  const root: Caller = {
    ...caller({ env, rest: { waitMs: options.waitMs ?? 60_000 } }),
    machine,
    floor: { ...floor, floorGB: options.floorGB ?? floor.floorGB },
  }
  return { root, slept: () => machine.memory.now() }
}

/**
 * One engine admitted in `ws` inside `root`, its admission given back at once.
 * @param ws - The checkout.
 * @param root - The caller.
 * @returns The admission.
 */
const admitted = (ws: Workspace, root: Caller): Promise<Admission> =>
  admit(ws, rootRun('test', [headless()], root), (held) => Promise.resolve(held))

it('a launch under the floor waits for memory to free, its job marked waiting for the floor until then', async () => {
  const { ws, job, env } = aJob()
  const seen: (typeof job.record.waiting)[] = []
  const { root, slept } = onMachine(env, [2, 2, 3, 6], {
    onSleep: () => {
      seen.push(job.record.waiting)
    },
  })
  const held = await admitted(ws, root)
  expect(slept()).toBeGreaterThan(0)
  // It reports its wait, which a run's time leaves out.
  expect(held.waitedMs).toBeGreaterThanOrEqual(slept())
  expect(seen.length).toBeGreaterThan(0)
  expect(seen.every((w) => w?.floor?.floorGB === floor.floorGB)).toBe(true)
  const said = describeWait(ws, repositoryPool(ws), seen[0]!)
  expect(said).toContain(floor.setting)
  expect(said).toMatch(/GB available/u)
  expect(job.record.waiting).toBeUndefined()
})

it('a launch looks for the memory sooner after a short wait than after a long one', async () => {
  const { ws, env } = aJob()
  const gaps: number[] = []
  const { root, slept } = onMachine(env, [...Array.from({ length: 9 }, () => 2), 6], {
    onSleep: () => {
      gaps.push(slept() - gaps.reduce((sum, gap) => sum + gap, 0))
    },
  })
  await admitted(ws, root)
  expect(gaps).toEqual(gaps.toSorted((a, b) => a - b))
  expect(gaps[0]).toBeLessThan(gaps.at(-1)!)
})

it('a launch still under the floor at its bound gives up LOW_MEMORY, retryable', async () => {
  const { ws, env } = aJob()
  const { root, slept } = onMachine(env, [2], { waitMs: 5000 })
  await expect(admitted(ws, root)).rejects.toMatchObject({
    code: 'LOW_MEMORY',
    retryable: true,
    details: { floorGB: 4, availableGB: 2 },
  })
  expect(slept()).toBeGreaterThanOrEqual(5000)
})

it('a job cancelled while it waits for the floor stops waiting', async () => {
  const { ws, job, env } = aJob()
  const { root } = onMachine(env, [2], {
    waitMs: Number.POSITIVE_INFINITY,
    onSleep: () => {
      job.cancel()
    },
  })
  await expect(admitted(ws, root)).rejects.toMatchObject({ code: 'CANCELLED' })
  expect(job.record.waiting).toBeUndefined()
})

it('a floor over the machine’s RAM fails at once, naming its setting, as no wait could meet it', async () => {
  const { ws, env } = aJob()
  const { root, slept } = onMachine(env, [2, 64], { floorGB: 48 })
  const waiting = admitted(ws, root)
  await expect(waiting).rejects.toMatchObject({
    code: 'MEMORY_FLOOR_UNREACHABLE',
    retryable: false,
  })
  await expect(waiting).rejects.toThrow(floor.setting)
  expect(slept()).toBe(0)
})
