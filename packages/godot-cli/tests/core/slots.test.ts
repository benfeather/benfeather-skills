import { chmodSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { admit, Job, poolReport, poolStatus, ownEnv } from '@benfeather-skills/engine-runtime'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { z } from 'zod'

import { engineCaller } from '../../src/core/engine-admission.ts'
import { godotPool } from '../../src/core/engine-limits.ts'
import { engine } from '../../src/core/environment.ts'
import { execute, operations } from '../../src/core/operations.ts'
import { loadOperations } from '../../src/registry.ts'
import { holdAdmission, holdSlots, rootContext, slotsEngine } from '../support/admissions.ts'
import { defined, fixture, inNamespace, restoreEnv } from '../support/fixtures.ts'

await loadOperations()

/**
 * doctor's result on `root`, with GODOT naming a stub there that answers --version, as doctor fails
 * without a Godot.
 * @param root - The root folder.
 * @returns What it gives.
 */
async function doctorOn(root: string): ReturnType<typeof execute> {
  const godot = join(root, '.tmp/godot')
  mkdirSync(join(root, '.tmp'), { recursive: true })
  writeFileSync(godot, '#!/bin/sh\necho 4.7.0\n')
  chmodSync(godot, 0o755)
  const saved = ownEnv()['GODOT']
  ownEnv()['GODOT'] = godot
  try {
    return await execute('doctor', {}, root)
  } finally {
    restoreEnv('GODOT', saved)
  }
}

let project: ReturnType<typeof fixture>
beforeEach(() => {
  project = fixture()
  ownEnv()['ENGINE_RUNTIME_SLOTS'] = '3'
})
afterEach(() => {
  delete ownEnv()['ENGINE_RUNTIME_SLOTS']
  delete ownEnv()['ENGINE_RUNTIME_SLOT_WAIT']
  project.close()
})

/**
 * Resolves once `ready` holds, polling, or fails after five seconds, which a busy machine may need.
 * @param ready - Whether it is ready.
 */
async function until(ready: () => boolean): Promise<void> {
  // oxlint-disable-next-line eslint/no-await-in-loop -- a poll: each look follows the last
  for (let i = 0; i < 500 && !ready(); i++) await Bun.sleep(10)
  expect(ready()).toBe(true)
}

/**
 * Holds `slots` engine slots in the project as `operation`, inside `env`'s admission if it names
 * one.
 * @param slots - The slots.
 * @param operation - The operation.
 * @param env - The environment it runs under.
 * @returns What it gives.
 */
const take = (
  slots: number,
  operation = 'test',
  env?: Readonly<Record<string, string | undefined>>,
) => holdSlots(project.ws, slots, operation, env)

it('slots are taken and given back, one holder a grant with its checkout and command', async () => {
  const one = await take(2, 'scenario run')
  const two = await take(1)
  const pool = poolStatus(godotPool(project.ws))
  expect({ size: pool.size, held: pool.held, free: pool.free }).toEqual({
    size: 3,
    held: 3,
    free: 0,
  })
  const rows = pool.holders.map((h) => [h.operation, h.slots, h.checkout])
  expect(rows.toSorted((a, b) => String(a[0]).localeCompare(String(b[0])))).toEqual([
    ['scenario run', 2, project.ws.root],
    ['test', 1, project.ws.root],
  ])
  expect(one.held.env['ENGINE_RUNTIME_ADMISSION']).toMatch(/./u)
  expect(one.held.waitedMs).toBe(0)
  await one.release()
  await two.release()
  expect(poolStatus(godotPool(project.ws)).held).toBe(0)
})

it("a run needing more slots than the machine config's pool holds is capped to it, with a note", async () => {
  delete ownEnv()['ENGINE_RUNTIME_SLOTS']
  const config = join(defined(ownEnv()['XDG_CONFIG_HOME']), 'engine-runtime')
  mkdirSync(config, { recursive: true })
  writeFileSync(join(config, 'config.json'), JSON.stringify({ slots: 2 }))
  const grant = await take(5, 'scenario run')
  expect(poolStatus(godotPool(project.ws))).toMatchObject({ size: 2, held: 2 })
  expect(poolStatus(godotPool(project.ws)).source).toContain(config)
  expect(grant.held.note).toContain('more than the pool')
  await grant.release()
})

it('a waiting job says so in job list, job wait and doctor, and gets the slots once freed', async () => {
  const holder = await take(3, 'verify')
  const job = new Job(project.ws, 'test', {})
  const queued = take(2, 'test', { ...ownEnv(), ENGINE_RUNTIME_JOB_DIR: job.directory })
  await until(() => job.record.waiting !== undefined)
  expect(job.record.waiting?.slots).toBe(2)

  const list = await execute('job list', {}, project.ws.root)
  expect(
    z
      .array(z.looseObject({ id: z.string(), waiting: z.unknown().optional() }))
      .parse(list.data)
      .find((j) => j.id === job.record.id),
  ).toMatchObject({ waiting: { slots: 2 } })
  const wait = await execute('job wait', { id: job.record.id, timeout: 0.2 }, project.ws.root)
  expect(wait.error?.code).toBe('JOB_WAIT_TIMEOUT')
  expect(wait.error?.message).toContain(
    `for 2 engine slots, which verify (pid ${String(process.pid)}, since`,
  )
  expect(wait.error?.message).toContain('in the main checkout: 3 hold')
  const report = poolReport(project.ws, godotPool(project.ws))
  expect(report.summary).toMatch(
    /^3 of 3 held by verify \(pid \d+, since .+\) in the main checkout: 3; 1 launches waiting$/u,
  )
  expect(report.waiting.map((w) => w['operation'])).toEqual(['test'])
  const doctor = await doctorOn(project.ws.root)
  expect(doctor.data).toMatchObject({
    jobs: [{ id: job.record.id, waiting: { slots: 2 } }],
    slots: { held: 3, waiting: [{ operation: 'test', job: job.record.id }] },
  })

  await holder.release()
  const grant = await queued
  expect(grant.held.waitedMs).toBeGreaterThan(0)
  expect(job.record.waiting).toBeUndefined()
  expect(poolStatus(godotPool(project.ws)).waiting).toEqual([])
  await grant.release()
  job.finish('passed', null)
})

it('the queue is first come, first served: a later single slot waits behind three', async () => {
  const holder = await take(1)
  const big = take(3, 'scenario run')
  await until(() => poolStatus(godotPool(project.ws)).waiting.length === 1)
  // Two slots are free, but the earlier waiter needs three.
  let small = false
  const later = (async () => {
    const grant = await take(1)
    small = true
    return grant
  })()
  await until(() => poolStatus(godotPool(project.ws)).waiting.length === 2)
  expect(small).toBe(false)
  await holder.release()
  const first = await big
  expect(small).toBe(false)
  await first.release()
  await (await later).release()
})

it('cancelling a waiting job ends its wait and leaves the queue', async () => {
  const holder = await take(3)
  const job = new Job(project.ws, 'scenario run', {})
  const queued = take(1, 'scenario run', { ...ownEnv(), ENGINE_RUNTIME_JOB_DIR: job.directory })
  await until(() => job.record.waiting !== undefined)
  job.cancel()
  await expect(queued).rejects.toThrow('was cancelled')
  await until(() => poolStatus(godotPool(project.ws)).waiting.length === 0)
  expect(job.record.waiting).toBeUndefined()
  await holder.release()
  job.finish('cancelled', null)
})

it("a launch inside another's processes takes only the slots its parent's grant lacks", async () => {
  const parent = await take(1, 'render run')
  const nested = await take(1, 'engine run', parent.held.env)
  expect(poolStatus(godotPool(project.ws)).held).toBe(1)
  await nested.release()
  const wider = await take(3, 'scenario run', parent.held.env)
  expect(poolStatus(godotPool(project.ws)).held).toBe(3)
  await wider.release()
  await parent.release()
  expect(poolStatus(godotPool(project.ws)).held).toBe(0)
})

it('a launch inside a wrapper that needs more than is free fails RESOURCE_BUSY at once, naming the holder, rather than queue', async () => {
  ownEnv()['ENGINE_RUNTIME_SLOTS'] = '2'
  // Two render runs hold a slot each; one starts a scenario run wanting two: no chain can deadlock.
  const renderA = await take(1, 'render run')
  const renderB = await take(1, 'render run')
  const refused = await take(2, 'scenario run', renderA.held.env).catch((e: unknown) => e)
  expect(refused).toMatchObject({
    code: 'RESOURCE_BUSY',
    details: {
      heldBy: expect.arrayContaining([
        expect.objectContaining({ operation: 'render run' }),
      ]) as unknown,
    },
  })
  expect(poolStatus(godotPool(project.ws)).waiting).toEqual([])
  await renderB.release()
  const granted = await take(2, 'scenario run', renderA.held.env)
  expect(poolStatus(godotPool(project.ws)).held).toBe(2)
  await granted.release()
  await renderA.release()
})

it('an admission gives its slots back when its launch fails, and hands its grant to the launch', async () => {
  const failing = admit(
    project.ws,
    {
      operation: 'test',
      engines: slotsEngine(2),
      inside: engineCaller(rootContext(project.ws)),
    },
    (held) => {
      expect(held.env['ENGINE_RUNTIME_ADMISSION']).toMatch(/./u)
      expect(poolStatus(godotPool(project.ws)).held).toBe(2)
      return Promise.reject(new Error('engine failed'))
    },
  )
  await expect(failing).rejects.toThrow('engine failed')
  expect(poolStatus(godotPool(project.ws)).held).toBe(0)
})

inNamespace('an engine run queues for a slot, and its timeout starts once it has one', async () => {
  const godot = join(project.ws.root, '.tmp/godot')
  project.write(
    '.tmp/godot',
    '#!/bin/sh\n[ "$1" = --version ] && echo 4.7.0 && exit 0\nsleep 0.5\n',
  )
  chmodSync(godot, 0o755)
  writeFileSync(join(project.ws.root, '.tmp/.keep'), '')
  ownEnv()['ENGINE_RUNTIME_SLOTS'] = '1'
  const holder = await take(1, 'verify')
  const run = engine(rootContext(project.ws), ['--headless'], {
    env: { ...ownEnv(), GODOT: godot },
    timeoutMs: 1500,
  })
  await until(() => poolStatus(godotPool(project.ws)).waiting.length === 1)
  await Bun.sleep(1200)
  await holder.release()
  const result = await run
  // It queued for longer than its limit, yet ran to its end.
  expect(result).toMatchObject({ exitCode: 0, timedOut: false })
  expect(result.slotWaitMs).toBeGreaterThan(1000)
  expect(poolStatus(godotPool(project.ws)).held).toBe(0)
})

it.each(['', 'soon'])(
  'a foreground scenario run, which records a job, waits only its wait when ENGINE_RUNTIME_SLOT_WAIT is %j',
  async (setting) => {
    const scenario = defined(operations.get('scenario run'))
    // The real operation's job, lease and wait, with a handler that only takes its slot.
    operations.set('scenario run', {
      ...scenario,
      handler: async (ctx) => {
        const grant = await holdAdmission(ctx.ws, {
          operation: 'scenario run',
          engines: slotsEngine(1),
          inside: engineCaller(ctx),
        })
        await grant.release()
        return null
      },
    })
    ownEnv()['ENGINE_RUNTIME_SLOT_WAIT'] = setting
    const holder = await take(3, 'verify')
    try {
      const outcome = await Promise.race([
        execute('scenario run', { names: ['nope'], wait: 1 }, project.ws.root),
        Bun.sleep(5000).then(() => null),
      ])
      expect(outcome?.jobId).toMatch(/./u)
      expect(outcome?.error).toMatchObject({ code: 'RESOURCE_BUSY', retryable: true })
    } finally {
      await holder.release()
      operations.set('scenario run', scenario)
    }
  },
)

it('doctor reports the GPU lease, its size and where that comes from', async () => {
  const checkout = fixture()
  ownEnv()['ENGINE_RUNTIME_GPU_SLOTS'] = '3'
  try {
    const doctor = await doctorOn(checkout.ws.root)
    expect(doctor.data).toMatchObject({ gpu: { size: 3, held: 0, free: 3 } })
    expect(JSON.stringify(doctor.data)).toContain('ENGINE_RUNTIME_GPU_SLOTS')
  } finally {
    delete ownEnv()['ENGINE_RUNTIME_GPU_SLOTS']
  }
})
