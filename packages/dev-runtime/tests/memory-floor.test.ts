// The memory floor's wait: a dip waits, bounded and cancellable, with its job marked waiting; a
// launch inside a memory claim and a floor over the machine's RAM fail at once.
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import {
  awaitMemoryFloor,
  describeWait,
  Job,
  jobVariable,
  memoryLimit,
  repositoryPool,
  withMemory,
  type MemoryMachine,
} from '../src/index.ts'
import { gib } from '../src/memory.ts'
import { checkout } from './fixtures.ts'

const closing: (() => void)[] = []
beforeEach(() => {
  process.env['GODOT_DEV_MEMORY_BUDGET_GB'] = '26.5'
})
afterEach(() => {
  delete process.env['GODOT_DEV_MEMORY_BUDGET_GB']
  vi.restoreAllMocks()
  for (const close of closing.splice(0)) close()
})

const floor = {
  floorGB: 4,
  setting: 'engine.memoryFloorGB in godot-dev.json',
  advice: 'See doctor.',
}

/**
 * A machine of 32 GB whose available memory reads `readings` in GB, one a sleep, the last held; its
 * clock moves only as it sleeps, and `onSleep` sees each sleep.
 */
function machine(readings: readonly number[], onSleep: () => void = () => {}) {
  let now = 0
  let sleeps = 0
  const fake: MemoryMachine = {
    available: () => (readings[Math.min(sleeps, readings.length - 1)] ?? 0) * gib,
    total: () => 32 * gib,
    now: () => now,
    sleep: (ms) => {
      now += ms
      sleeps += 1
      onSleep()
      return Promise.resolve()
    },
  }
  return { fake, slept: () => now }
}

/** A job in a fresh checkout, finished after the test. */
function aJob() {
  const made = checkout()
  closing.push(made.close)
  const job = new Job(made.ws, 'test', {})
  closing.push(() => {
    job.finish('passed', null)
  })
  return { ws: made.ws, job, env: { [jobVariable]: job.directory } }
}

it('a launch under the floor waits for memory to free, its job marked waiting for the floor until then', async () => {
  const { ws, job, env } = aJob()
  const seen: (typeof job.record.waiting)[] = []
  const { fake, slept } = machine([2, 2, 3, 6], () => {
    seen.push(job.record.waiting)
  })
  const waited = await awaitMemoryFloor(floor, { env, machine: fake, waitMs: 60_000 })
  expect(slept()).toBeGreaterThan(0)
  // It reports its wait, which a run's time leaves out.
  expect(waited).toBe(slept())
  expect(seen.length).toBeGreaterThan(0)
  expect(seen.every((w) => w?.floor?.floorGB === floor.floorGB)).toBe(true)
  const said = describeWait(ws, repositoryPool(ws), seen[0] as NonNullable<(typeof seen)[0]>)
  expect(said).toContain(floor.setting)
  expect(said).toMatch(/GB available/u)
  expect(job.record.waiting).toBeUndefined()
})

it('a launch still under the floor at its bound gives up LOW_MEMORY, retryable', async () => {
  const { env } = aJob()
  const { fake, slept } = machine([2])
  await expect(awaitMemoryFloor(floor, { env, machine: fake, waitMs: 5000 })).rejects.toMatchObject(
    { code: 'LOW_MEMORY', retryable: true, details: { floorGB: 4, availableGB: 2 } },
  )
  expect(slept()).toBeGreaterThanOrEqual(5000)
})

it('a job cancelled while it waits for the floor stops waiting', async () => {
  const { job, env } = aJob()
  const { fake } = machine([2], () => {
    job.cancel()
  })
  await expect(
    awaitMemoryFloor(floor, { env, machine: fake, waitMs: Number.POSITIVE_INFINITY }),
  ).rejects.toMatchObject({ code: 'CANCELLED' })
  expect(job.record.waiting).toBeUndefined()
})

it('a launch inside an engine memory claim fails LOW_MEMORY, retryable, at once rather than wait', async () => {
  const { ws } = aJob()
  const { fake, slept } = machine([2, 6])
  const limit = memoryLimit(1, 1, { setting: 'engine.memoryGB', owner: 'godot-dev' })
  const nested = withMemory(ws, limit, {}, (env) =>
    awaitMemoryFloor(floor, { env, machine: fake, waitMs: 60_000 }),
  )
  await expect(nested).rejects.toMatchObject({ code: 'LOW_MEMORY', retryable: true })
  expect(slept()).toBe(0)
})

it('a floor over the machine’s RAM fails at once, naming its setting, as no wait could meet it', async () => {
  const { env } = aJob()
  const { fake, slept } = machine([2, 64])
  const high = { ...floor, floorGB: 48 }
  const waiting = awaitMemoryFloor(high, { env, machine: fake, waitMs: 60_000 })
  await expect(waiting).rejects.toMatchObject({
    code: 'MEMORY_FLOOR_UNREACHABLE',
    retryable: false,
  })
  await expect(waiting).rejects.toThrow(floor.setting)
  expect(slept()).toBe(0)
})
