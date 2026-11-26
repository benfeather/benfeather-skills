import '../../src/registry.ts'
import { chmodSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { admit, Job, poolReport, poolStatus } from 'dev-runtime'
import { afterEach, beforeEach, expect, it } from 'vitest'

import { engineCaller } from '../../src/core/engine-admission.ts'
import { godotPool } from '../../src/core/engine-limits.ts'
import { engine } from '../../src/core/environment.ts'
import { execute, operations } from '../../src/core/operations.ts'
import { holdAdmission, rootContext, type Held } from '../support/admissions.ts'
import { defined, fixture } from '../support/fixtures.ts'

let project: ReturnType<typeof fixture>
beforeEach(() => {
  project = fixture()
  process.env['GODOT_DEV_SLOTS'] = '3'
})
afterEach(() => {
  delete process.env['GODOT_DEV_SLOTS']
  delete process.env['GODOT_DEV_SLOT_WAIT']
  project.close()
})

/** Resolves once `ready` holds, polling, or fails after five seconds, which a busy machine may need. */
async function until(ready: () => boolean): Promise<void> {
  for (let i = 0; i < 500 && !ready(); i++) await Bun.sleep(10)
  expect(ready()).toBe(true)
}

/** An engine taking `slots` engine slots and next to no memory, so only the slot pool binds. */
const slotsOf = (slots: number) => [
  {
    render: 'headless' as const,
    memory: { claimBytes: 1, limitBytes: undefined, setting: 'the test' },
    slots,
  },
]

/**
 * Holds `slots` engine slots in the project as `operation`, inside `env`'s admission if it names
 * one.
 */
const take = (
  slots: number,
  operation = 'test',
  env: Readonly<Record<string, string | undefined>> = process.env,
): Promise<Held> =>
  holdAdmission(project.ws, {
    operation,
    engines: slotsOf(slots),
    inside: engineCaller(rootContext(project.ws, { env })),
  })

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
  expect(one.held.env['DEV_RUNTIME_ADMISSION']).toBeTruthy()
  expect(one.held.waitedMs).toBe(0)
  await one.release()
  await two.release()
  expect(poolStatus(godotPool(project.ws)).held).toBe(0)
})

it('a run needing more slots than the pool holds is capped to it, with a note', async () => {
  delete process.env['GODOT_DEV_SLOTS']
  project.write(
    'godot-dev.json',
    JSON.stringify({ version: 1, devShell: 'none', engine: { slots: 2 } }),
  )
  const grant = await take(5, 'scenario run')
  expect(poolStatus(godotPool(project.ws))).toMatchObject({
    size: 2,
    source: 'engine.slots',
    held: 2,
  })
  expect(grant.held.note).toContain('more than the pool')
  await grant.release()
})

it('a waiting job says so in job list, job wait and doctor, and gets the slots once freed', async () => {
  const holder = await take(3, 'verify')
  const job = new Job(project.ws, 'test', {})
  const queued = take(2, 'test', { ...process.env, GODOT_DEV_JOB_DIR: job.directory })
  await until(() => job.record.waiting !== undefined)
  expect(job.record.waiting?.slots).toBe(2)

  const list = await execute('job list', {}, project.ws.root)
  expect(
    (list.data as { id: string; waiting?: unknown }[]).find((j) => j.id === job.record.id),
  ).toMatchObject({ waiting: { slots: 2 } })
  const wait = await execute('job wait', { id: job.record.id, timeout: 0.2 }, project.ws.root)
  expect(wait.error?.code).toBe('JOB_WAIT_TIMEOUT')
  expect(wait.error?.message).toContain(
    `for 2 engine slots, which verify (pid ${String(process.pid)}, since`,
  )
  expect(wait.error?.message).toContain('in the main checkout: 3 hold')
  const report = poolReport(project.ws, godotPool(project.ws)) as {
    summary: string
    waiting: { operation: string }[]
  }
  expect(report.summary).toMatch(
    /^3 of 3 held by verify \(pid \d+, since .+\) in the main checkout: 3; 1 launches waiting$/u,
  )
  expect(report.waiting.map((w) => w.operation)).toEqual(['test'])
  const doctor = await execute('doctor', {}, project.ws.root)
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
  const queued = take(1, 'scenario run', { ...process.env, GODOT_DEV_JOB_DIR: job.directory })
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
  process.env['GODOT_DEV_SLOTS'] = '2'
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
      engines: slotsOf(2),
      readsImport: false,
      queue: 'wait',
      inside: engineCaller(rootContext(project.ws)),
    },
    (held) => {
      expect(held.env['DEV_RUNTIME_ADMISSION']).toBeTruthy()
      expect(poolStatus(godotPool(project.ws)).held).toBe(2)
      return Promise.reject(new Error('engine failed'))
    },
  )
  await expect(failing).rejects.toThrow('engine failed')
  expect(poolStatus(godotPool(project.ws)).held).toBe(0)
})

it('an engine run queues for a slot, and its timeout starts once it has one', async () => {
  const godot = join(project.ws.root, '.tmp/godot')
  project.write(
    '.tmp/godot',
    '#!/bin/sh\n[ "$1" = --version ] && echo 4.7.0 && exit 0\nsleep 0.5\n',
  )
  chmodSync(godot, 0o755)
  writeFileSync(join(project.ws.root, '.tmp/.keep'), '')
  process.env['GODOT_DEV_SLOTS'] = '1'
  const holder = await take(1, 'verify')
  const run = engine(rootContext(project.ws), ['--headless'], {
    env: { ...process.env, GODOT: godot },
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
  'a foreground scenario run, which records a job, waits only its wait when GODOT_DEV_SLOT_WAIT is %j',
  async (setting) => {
    const scenario = defined(operations.get('scenario run'))
    // The real operation's job, lease and wait, with a handler that only takes its slot.
    operations.set('scenario run', {
      ...scenario,
      handler: async (ctx) => {
        const grant = await holdAdmission(ctx.ws, {
          operation: 'scenario run',
          engines: slotsOf(1),
          inside: engineCaller(ctx),
        })
        await grant.release()
        return null
      },
    })
    process.env['GODOT_DEV_SLOT_WAIT'] = setting
    const holder = await take(3, 'verify')
    try {
      const outcome = await Promise.race([
        execute('scenario run', { names: ['nope'], wait: 1 }, project.ws.root),
        Bun.sleep(5000).then(() => null),
      ])
      expect(outcome?.jobId).toBeTruthy()
      expect(outcome?.error).toMatchObject({ code: 'RESOURCE_BUSY', retryable: true })
    } finally {
      await holder.release()
      operations.set('scenario run', scenario)
    }
  },
)

it('doctor reports the GPU lease, its size and where that comes from', async () => {
  const project = fixture()
  process.env['GODOT_DEV_GPU_SLOTS'] = '3'
  try {
    const doctor = await execute('doctor', {}, project.ws.root)
    expect(doctor.data).toMatchObject({ gpu: { size: 3, held: 0, free: 3 } })
    expect(JSON.stringify(doctor.data)).toContain('GODOT_DEV_GPU_SLOTS')
  } finally {
    delete process.env['GODOT_DEV_GPU_SLOTS']
  }
})
