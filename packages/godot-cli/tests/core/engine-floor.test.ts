// An engine launch under the memory floor waits for it holding no engine slots, and once its slots
// are granted checks the floor again, giving up rather than wait holding them. Its grant counts
// every admission wait, so a run's time leaves them out.
import { memoryPool, poolStatus, takeSlots, type MemoryMachine } from 'dev-runtime'
import { afterEach, beforeEach, expect, it } from 'vitest'

import { engineMemory, godotPool, withEngineSlots } from '../../src/core/engine-limits.ts'
import { fixture } from '../support/fixtures.ts'

const gib = 2 ** 30
let project: ReturnType<typeof fixture>
let floorBefore: string | undefined
beforeEach(() => {
  project = fixture()
  floorBefore = process.env['GODOT_DEV_MEMORY_FLOOR_GB']
  process.env['GODOT_DEV_MEMORY_FLOOR_GB'] = '4'
  process.env['GODOT_DEV_MEMORY_BUDGET_GB'] = '64'
})
afterEach(() => {
  delete process.env['GODOT_DEV_MEMORY_BUDGET_GB']
  if (floorBefore === undefined) delete process.env['GODOT_DEV_MEMORY_FLOOR_GB']
  else process.env['GODOT_DEV_MEMORY_FLOOR_GB'] = floorBefore
  project.close()
})

/**
 * A 32 GB machine whose available memory reads `readings` in GB, one a reading, the last held; its
 * clock moves only as it sleeps, and `onSleep` sees each sleep.
 */
function machine(readings: readonly number[], onSleep: () => void = () => {}) {
  let now = 0
  let reads = 0
  const fake: MemoryMachine = {
    available: () => (readings[Math.min(reads++, readings.length - 1)] ?? 0) * gib,
    total: () => 32 * gib,
    now: () => now,
    sleep: (ms) => {
      now += ms
      onSleep()
      return Promise.resolve()
    },
  }
  return { fake, slept: () => now }
}

it('a launch under the floor waits for memory holding no engine slots, then runs', async () => {
  const held: number[] = []
  const { fake, slept } = machine([2, 2, 2, 8], () => {
    held.push(poolStatus(godotPool(project.ws)).held)
  })
  const ran = await withEngineSlots(
    project.ws,
    1,
    { memory: undefined, machine: fake, waitMs: 60_000 },
    (_env, grant) =>
      Promise.resolve({ held: poolStatus(godotPool(project.ws)).held, waitedMs: grant.waitedMs }),
  )
  expect(slept()).toBeGreaterThan(0)
  expect(held.length).toBeGreaterThan(0)
  expect(held.every((h) => h === 0)).toBe(true)
  expect(ran.held).toBeGreaterThan(0)
  expect(ran.waitedMs).toBeGreaterThanOrEqual(slept())
})

it("a launch that queues for its memory claim counts that wait in its grant's waitedMs", async () => {
  const pool = memoryPool()
  const holder = await takeSlots(project.ws, pool.size, { pool, operation: 'scenario run' })
  const { fake } = machine([8])
  const launch = withEngineSlots(
    project.ws,
    1,
    { memory: engineMemory(project.ws), machine: fake, waitMs: 60_000 },
    (_env, grant) => Promise.resolve(grant.waitedMs),
  )
  for (let i = 0; i < 500 && poolStatus(memoryPool()).waiting.length === 0; i++) await Bun.sleep(10)
  const queued = performance.now()
  await Bun.sleep(50)
  const released = performance.now()
  holder.release()
  expect(await launch).toBeGreaterThanOrEqual(released - queued)
})

it('a launch whose memory drops under the floor while it takes its slots gives up LOW_MEMORY, retryable, without waiting', async () => {
  let ran = false
  const { fake, slept } = machine([8, 2])
  const launch = withEngineSlots(
    project.ws,
    1,
    { memory: undefined, machine: fake, waitMs: 60_000 },
    () => {
      ran = true
      return Promise.resolve()
    },
  )
  await expect(launch).rejects.toMatchObject({ code: 'LOW_MEMORY', retryable: true })
  expect(ran).toBe(false)
  expect(slept()).toBe(0)
  expect(poolStatus(godotPool(project.ws)).held).toBe(0)
})
