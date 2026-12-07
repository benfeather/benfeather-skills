// Admission through its interface: a run's grants taken in order, nested runs covered, and the
// follow-ups of #213, #235 and #237 that lie in engine-runtime, each a case.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { expect, it } from 'vitest'
import { z } from 'zod'

import { admit, describeWait, poolDirectory, repositoryPool, type Run } from '../src/index.ts'
import { processIdentity } from '../src/process-identity.ts'
import { abandonedMs } from '../src/recovery-guard.ts'
import { protocol, stamped } from '../src/protocol.ts'
import {
  aJob,
  caller,
  headless,
  parked,
  pools,
  scratch,
  type CallRun,
} from './admission-support.ts'

/** A GPU holder record as a build before #230 read it: its slots alone. */
const legacyRecord = z.looseObject({ slots: z.number() })

/**
 * An environment's set variables.
 * @param env - The environment.
 * @returns Its set variables.
 */
const stringsOf = (env: Readonly<Record<string, string | undefined>>): Record<string, string> =>
  Object.fromEntries(
    Object.entries(env).filter((entry): entry is [string, string] => entry[1] !== undefined),
  )

/**
 * A run of one headless engine, inside `inside`.
 * @param inside - The caller or admission it runs inside.
 * @param extra - Any other fields of the run.
 * @returns The run.
 */
const engineRun = (inside: Run['inside'], extra: Partial<CallRun> = {}): CallRun => ({
  operation: 'test',
  engines: [headless()],
  inside,
  ...extra,
})

/**
 * A drawn turn on the GPU with no engine of its own, inside `inside`.
 * @param inside - The caller or admission it runs inside.
 * @param timed - Whether it waits a bounded time.
 * @returns The run.
 */
const gpuTurn = (inside: Run['inside'], timed: boolean): CallRun => ({
  operation: timed ? 'frame timing' : 'scene shot',
  render: 'gpu',
  timed,
  engines: [],
  inside,
})

it('a run nested in an admission takes only what that one lacks, waiting for nothing', async () => {
  const ws = scratch()
  const root = caller({ env: { ENGINE_RUNTIME_SLOTS: '1' } })
  const nested = await admit(ws, engineRun(root), (held) =>
    admit(ws, engineRun(held), (inner) => Promise.resolve(inner.waitedMs)),
  )
  expect(nested).toBe(0)
})

it('a root caller whose environment names a live admission takes only what it lacks', async () => {
  const ws = scratch()
  const root = caller({ env: { ENGINE_RUNTIME_SLOTS: '1' } })
  const waited = await admit(ws, engineRun(root), (held) => {
    const child = caller({ env: { ENGINE_RUNTIME_SLOTS: '1', ...stringsOf(held.env) } })
    return admit(ws, engineRun(child), (inner) => Promise.resolve(inner.waitedMs))
  })
  expect(waited).toBe(0)
})

it('a root caller whose environment names an ended admission takes its own', async () => {
  const ws = scratch()
  const root = caller({ env: { ENGINE_RUNTIME_SLOTS: '1' } })
  const ended = await admit(ws, engineRun(root), (held) => Promise.resolve(held.env))
  const after = caller({ env: { ENGINE_RUNTIME_SLOTS: '1', ...stringsOf(ended) } })
  const other = parked()
  const holding = admit(ws, { ...engineRun(root), operation: 'bake' }, () => other.wait)
  await expect.poll(() => readdirSync(join(poolDirectory(ws, pools()), 'holders'))).toHaveLength(1)
  await expect(admit(ws, engineRun(after), () => Promise.resolve())).rejects.toMatchObject({
    code: 'RESOURCE_BUSY',
  })
  other.free()
  await holding
})

it('a run is refused while another holds the pool, naming it, and admitted once it ends', async () => {
  const ws = scratch()
  const root = caller({ env: { ENGINE_RUNTIME_SLOTS: '1' } })
  const other = parked()
  const holding = admit(ws, { ...engineRun(root), operation: 'bake' }, () => other.wait)
  await expect.poll(() => readdirSync(join(poolDirectory(ws, pools()), 'holders'))).toHaveLength(1)
  await expect(admit(ws, engineRun(root), () => Promise.resolve())).rejects.toMatchObject({
    code: 'RESOURCE_BUSY',
    details: { heldBy: [{ operation: 'bake', pid: process.pid }] },
  })
  other.free()
  await holding
  await expect(admit(ws, engineRun(root), () => Promise.resolve('ran'))).resolves.toBe('ran')
})

it('two chains each holding a slot refuse their nested runs at once rather than queue into a deadlock (#291)', async () => {
  const ws = scratch()
  const root = caller({ env: { ENGINE_RUNTIME_SLOTS: '2' }, rest: { waitMs: 60_000 } })
  const wider = (held: Run['inside']) => engineRun(held, { engines: [headless(), headless()] })
  // Each chain starts its nested run only once both hold their slot.
  const arrived = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
  const bothHold = Promise.all(arrived.map(({ promise }) => promise))
  const chain = (arrive: () => void) =>
    admit(ws, engineRun(root), async (held) => {
      arrive()
      await bothHold
      return admit(ws, wider(held), () => Promise.resolve()).catch((error: unknown) => error)
    })
  const refused = await Promise.all(arrived.map(({ resolve }) => chain(resolve)))
  expect(refused).toMatchObject([{ code: 'RESOURCE_BUSY' }, { code: 'RESOURCE_BUSY' }])
})

it('a tokenless holder record still counts (#213)', async () => {
  const ws = scratch()
  const holders = join(poolDirectory(ws, pools()), 'holders')
  mkdirSync(holders, { recursive: true })
  const record = { pid: process.pid, identity: processIdentity(process.pid), slots: 1, covers: 1 }
  writeFileSync(
    join(holders, 'old-build.json'),
    JSON.stringify(stamped({ ...record, operation: 'bake' })),
  )
  const root = caller({ env: { ENGINE_RUNTIME_SLOTS: '1' } })
  await expect(admit(ws, engineRun(root), () => Promise.resolve())).rejects.toMatchObject({
    code: 'RESOURCE_BUSY',
    details: { heldBy: [{ operation: 'bake' }] },
  })
})

it('a stale pool lock whose recovery another holds fails by the wait, not the guard (#213)', async () => {
  const ws = scratch()
  const lock = join(poolDirectory(ws, pools()), 'lock')
  mkdirSync(lock, { recursive: true })
  const gone = Bun.spawnSync(['true']).pid
  const owner = {
    protocol,
    pid: gone,
    identity: 'gone',
    token: 'gone',
    command: 'bake',
    startedAt: '',
  }
  writeFileSync(join(lock, 'owner.json'), JSON.stringify(owner))
  mkdirSync(`${lock}.recovering`)
  writeFileSync(join(`${lock}.recovering`, 'token'), 'another recovery')
  const started = performance.now()
  const root = caller({ rest: { waitMs: 50 } })
  await expect(admit(ws, engineRun(root), () => Promise.resolve())).rejects.toMatchObject({
    code: 'RESOURCE_BUSY',
  })
  expect(performance.now() - started).toBeLessThan(abandonedMs)
})

it('a 1e300 GB budget is refused naming its setting (#213)', async () => {
  const root = caller({ env: { ENGINE_RUNTIME_MEMORY_BUDGET_GB: '1e300' } })
  const refused = admit(scratch(), engineRun(root), () => Promise.resolve())
  await expect(refused).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' })
  await expect(refused).rejects.toSatisfy((error: unknown) =>
    JSON.stringify(error).includes('ENGINE_RUNTIME_MEMORY_BUDGET_GB'),
  )
})

it("the oversize note reaches the job's log whatever its launch does (#213)", async () => {
  const ws = scratch()
  const { job, env } = aJob(ws)
  const root = caller({ env })
  const run = { ...engineRun(root), engines: [headless(6), headless(6)] }
  const failing = admit(ws, run, () => Promise.reject(new Error('the run failed')))
  await expect(failing).rejects.toThrow('the run failed')
  expect(readFileSync(job.log('slot-wait'), 'utf8')).toContain('runs alone')
})

it('a run its enclosing claim covers whole starts under the floor, waiting for nothing', async () => {
  const ws = scratch()
  const root = caller()
  const waited = await admit(ws, engineRun(root), (held) => {
    const low = caller({ env: stringsOf(held.env), machine: { availableGB: [0.5] } })
    return admit(ws, engineRun(low), (inner) => Promise.resolve(inner.waitedMs))
  })
  expect(waited).toBe(0)
})

it('a run that outgrows its enclosing claim under the floor fails LOW_MEMORY at once, naming the claim and running outside it', async () => {
  const ws = scratch()
  const root = caller()
  const refused = await admit(ws, engineRun(root, { operation: 'render run' }), (held) => {
    const low = caller({
      env: stringsOf(held.env),
      machine: { availableGB: [0.5] },
      rest: { waitMs: 60_000 },
    })
    const wider = engineRun(low, { operation: 'scenario run', engines: [headless(), headless()] })
    return admit(ws, wider, () => Promise.resolve()).catch((error: unknown) => error)
  })
  expect(refused).toMatchObject({
    code: 'LOW_MEMORY',
    retryable: true,
    details: {
      heldBy: [expect.objectContaining({ operation: 'render run' })],
      instead: expect.stringContaining('outside render run') as unknown,
    },
  })
})

it('a floor dip that recovers admits, its wait counted', async () => {
  const root = caller({ machine: { availableGB: [0.5, 0.5, 4] }, rest: { waitMs: 60_000 } })
  const waited = await admit(scratch(), engineRun(root), (held) => Promise.resolve(held.waitedMs))
  expect(waited).toBeGreaterThan(0)
})

it("the floor wait's GB figure is the machine's (#213)", async () => {
  const ws = scratch()
  const { job, env } = aJob(ws)
  const seen: (typeof job.record.waiting)[] = []
  const onSleep = () => {
    seen.push(job.record.waiting)
  }
  const root = caller({
    env,
    machine: { availableGB: [0.25, 4], onSleep },
    rest: { waitMs: 60_000 },
  })
  await admit(ws, engineRun(root), () => Promise.resolve())
  const waiting = seen[0]!
  expect(describeWait(ws, repositoryPool(ws), waiting)).toContain('with 0.25 GB available')
})

it('a replan to timed reports granted.timed (#235)', async () => {
  const ws = scratch()
  const root = caller()
  const first = await admit(ws, gpuTurn(root, false), (held) => Promise.resolve(held.granted))
  const replanned = await admit(ws, gpuTurn(root, true), (held) => Promise.resolve(held.granted))
  expect(first).toEqual({ render: 'gpu', timed: false })
  expect(replanned).toEqual({ render: 'gpu', timed: true })
  // A run inside a timed grant has the card alone too.
  const inside = await admit(ws, gpuTurn(root, true), (held) =>
    admit(ws, gpuTurn(held, false), (inner) => Promise.resolve(inner.granted.timed)),
  )
  expect(inside).toBe(true)
})

it('a size-1 timed GPU grant reads as full to the record format before #230 (#237)', async () => {
  const root = caller({ env: { ENGINE_RUNTIME_GPU_SLOTS: '1' } })
  const held = await admit(scratch(), gpuTurn(root, true), () => {
    const folder = join(pools(), 'gpu', 'holders')
    const records = readdirSync(folder).map((name) =>
      z.parse(
        legacyRecord,
        z.parse(z.json(), JSON.parse(readFileSync(join(folder, name), 'utf8'))),
      ),
    )
    return Promise.resolve(records.reduce((sum, record) => sum + record.slots, 0))
  })
  // A reader before #230 sized the lease two and ignored `of`.
  expect(held).toBeGreaterThanOrEqual(2)
})

it('a timed run inside a shared GPU grant is refused, naming the grant (#237)', async () => {
  const ws = scratch()
  const nested = admit(ws, gpuTurn(caller(), false), (held) =>
    admit(ws, gpuTurn(held, true), () => Promise.resolve()),
  )
  await expect(nested).rejects.toMatchObject({
    code: 'GPU_NOT_EXCLUSIVE',
    details: { heldBy: [{ operation: 'scene shot' }] },
  })
})
