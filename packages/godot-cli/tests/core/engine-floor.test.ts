// A godot-cli engine launch under engine.memoryFloorGB waits for it holding no engine slots, and once
// its slots are granted checks the floor again, giving up rather than wait holding them. Its
// admission counts every wait, so a run's time leaves them out.
import {
  admit,
  memoryPool,
  poolStatus,
  type Machine,
  type MemoryMachine,
  ownEnv,
} from '@benfeather-skills/engine-runtime'
import { fakeMachine } from '@benfeather-skills/engine-runtime/testing'
import { afterEach, beforeEach, expect, it } from 'vitest'

import { engineCaller } from '../../src/core/engine-admission.ts'
import { engineClaims, godotPool } from '../../src/core/engine-limits.ts'
import { holdAdmission, rootContext, testPools } from '../support/admissions.ts'
import { fixture, poll } from '../support/fixtures.ts'

const gib = 2 ** 30
let project: ReturnType<typeof fixture>
let floorBefore: string | undefined
beforeEach(() => {
  project = fixture()
  floorBefore = ownEnv()['GODOT_CLI_MEMORY_FLOOR_GB']
  ownEnv()['GODOT_CLI_MEMORY_FLOOR_GB'] = '4'
  ownEnv()['ENGINE_RUNTIME_MEMORY_BUDGET_GB'] = '64'
})
afterEach(() => {
  delete ownEnv()['ENGINE_RUNTIME_MEMORY_BUDGET_GB']
  if (floorBefore === undefined) delete ownEnv()['GODOT_CLI_MEMORY_FLOOR_GB']
  else ownEnv()['GODOT_CLI_MEMORY_FLOOR_GB'] = floorBefore
  project.close()
})

/**
 * A 32 GB machine whose available memory reads `readings` in GB, one a reading, the last held; its
 * clock moves only as it sleeps, and `onSleep` sees each sleep.
 * @param readings - The readings.
 * @param onSleep - The on sleep.
 * @returns A 32 GB machine whose available memory reads `readings` in GB, one a reading, the last
 *   held.
 */
function scriptedMachine(readings: readonly number[], onSleep: () => void = () => {}) {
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
  const machine: Machine = { ...fakeMachine({ pools: testPools() }), memory: fake }
  return { machine, slept: () => now }
}

/**
 * Admits one headless godot-cli engine on `machine`, running `launch` inside.
 * @param machine - The machine.
 * @param launch - The launch.
 * @returns The t.
 */
function launchOn<T>(machine: Machine, launch: (waitedMs: number) => Promise<T>): Promise<T> {
  const { ws } = project
  return admit(
    ws,
    {
      operation: 'test',
      engines: engineClaims(ws),
      inside: engineCaller(rootContext(ws), machine),
    },
    (held) => launch(held.waitedMs),
  )
}

it('a launch under the floor waits for memory holding no engine slots, then runs', async () => {
  const held: number[] = []
  const { machine, slept } = scriptedMachine([2, 2, 2, 8], () => {
    held.push(poolStatus(godotPool(project.ws)).held)
  })
  const ran = await launchOn(machine, (waitedMs) =>
    Promise.resolve({ held: poolStatus(godotPool(project.ws)).held, waitedMs }),
  )
  expect(slept()).toBeGreaterThan(0)
  expect(held.length).toBeGreaterThan(0)
  expect(held.every((h) => h === 0)).toBe(true)
  expect(ran.held).toBeGreaterThan(0)
  expect(ran.waitedMs).toBeGreaterThanOrEqual(slept())
})

it("a launch that queues for its memory claim counts that wait in its admission's waitedMs", async () => {
  const pool = memoryPool()
  const whole = { claimBytes: pool.size, limitBytes: pool.size, setting: 'engine.memoryGB' }
  // The holder's own launch reads this machine's memory, not the scripted one: no floor for it
  ownEnv()['GODOT_CLI_MEMORY_FLOOR_GB'] = '0'
  const holder = await holdAdmission(project.ws, {
    operation: 'scenario run',
    engines: [{ render: 'headless', memory: whole }],
  })
  ownEnv()['GODOT_CLI_MEMORY_FLOOR_GB'] = '4'
  const { machine } = scriptedMachine([8])
  const launch = launchOn(machine, (waitedMs) => Promise.resolve(waitedMs))
  await poll(() => poolStatus(memoryPool()).waiting.length > 0, 5000)
  const queued = performance.now()
  await Bun.sleep(50)
  const released = performance.now()
  await holder.release()
  expect(await launch).toBeGreaterThanOrEqual(released - queued)
})

it('a launch whose memory drops under the floor while it takes its slots gives up LOW_MEMORY, retryable, without waiting', async () => {
  let ran = false
  const { machine, slept } = scriptedMachine([8, 2])
  const launch = launchOn(machine, () => {
    ran = true
    return Promise.resolve()
  })
  await expect(launch).rejects.toMatchObject({ code: 'LOW_MEMORY', retryable: true })
  expect(ran).toBe(false)
  expect(slept()).toBe(0)
  expect(poolStatus(godotPool(project.ws)).held).toBe(0)
})
