import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import {
  gpuPool,
  memoryLimit,
  memoryPool,
  poolReport,
  poolStatus,
  repositoryPool,
  takeSlots,
  withGpu,
  withMemory,
  withSlots,
  type SlotHolder,
} from '../src/index.ts'
import { gib } from '../src/memory.ts'
import { processRecord } from '../src/process-record.ts'
import { checkout, until } from './fixtures.ts'

const closing: (() => void)[] = []
beforeEach(() => {
  // The incident's host: 30.5 GB of RAM less the 4 GB reserve.
  process.env['GODOT_DEV_MEMORY_BUDGET_GB'] = '26.5'
})
afterEach(() => {
  delete process.env['GODOT_DEV_MEMORY_BUDGET_GB']
  vi.restoreAllMocks()
  for (const close of closing.splice(0)) close()
})

/** A checkout closed after the test. */
function repo(name?: string) {
  const made = checkout(name)
  closing.push(made.close)
  return made.ws
}

/** The memory limit of a run of `copies` engine processes of `gb` each. */
const cap = (gb: number, copies = 1) =>
  memoryLimit(gb, copies, { setting: 'engine.memoryGB', owner: 'godot-dev' })

/** A claim of `gb` held until released, as a running engine holds one. */
const hold = (ws: ReturnType<typeof repo>, gb: number, operation = 'test') =>
  takeSlots(ws, gb * gib, { pool: memoryPool(), operation })

/** A claim taken through withMemory, settling once granted, and released when `done` resolves. */
function claim(
  ws: ReturnType<typeof repo>,
  limit: ReturnType<typeof cap>,
  options: Parameters<typeof withMemory>[2],
) {
  const state = { granted: false, finish: () => {} }
  const done = new Promise<void>((resolve) => {
    state.finish = resolve
  })
  const settled = withMemory(ws, limit, options, async () => {
    state.granted = true
    await done
  })
  return { state, settled }
}

/** A holder record of the memory pool, written as another process would. */
function writeHolder(record: Partial<SlotHolder> & Pick<SlotHolder, 'pid' | 'identity'>) {
  const holders = join(memoryPool().directory, 'holders')
  mkdirSync(holders, { recursive: true })
  const full = { token: 'other', covers: 0, operation: 'engine run', checkout: '/elsewhere' }
  writeFileSync(
    join(holders, 'other.json'),
    JSON.stringify({ ...full, job: null, since: new Date().toISOString(), ...record }),
  )
}

it('the incident: a 24 GB scenario waits behind two 6 GB tests, naming both, and runs once they end', async () => {
  const ws = repo()
  const said = vi.spyOn(console, 'error').mockImplementation(() => {})
  const tests = [await hold(ws, 6, 'test'), await hold(ws, 6, 'gut')]
  const scenario = claim(ws, cap(6, 4), { operation: 'scenario run' })
  await until(() => poolStatus(memoryPool()).waiting.length === 1)
  expect(scenario.state.granted).toBe(false)
  const notice = String(said.mock.calls[0]?.[0])
  expect(notice).toContain("24 GB of the machine's 26.5 GB engine memory")
  expect(notice).toMatch(/test \(pid \d+, since .+\) in the main checkout: 6 GB/u)
  expect(notice).toMatch(/gut \(pid \d+, since .+\) in the main checkout: 6 GB/u)
  for (const test of tests) test.release()
  await until(() => scenario.state.granted)
  scenario.state.finish()
  await scenario.settled
  expect(poolStatus(memoryPool()).held).toBe(0)
})

it('runs claim what they are expected to use, so two whose limits pass the budget run together', async () => {
  const ws = repo()
  const said = vi.spyOn(console, 'error').mockImplementation(() => {})
  const light = () =>
    memoryLimit(8, 3, { setting: 'engine.memoryGB', owner: 'godot-dev', claimGB: 3 })
  const first = claim(ws, light(), { operation: 'scenario run' })
  const second = claim(ws, light(), { operation: 'scenario run' })
  await until(() => first.state.granted && second.state.granted)
  expect(poolReport(ws, memoryPool())).toMatchObject({
    holders: [
      { amount: '9 GB', limit: '24 GB' },
      { amount: '9 GB', limit: '24 GB' },
    ],
  })
  const third = claim(ws, light(), { operation: 'scenario run' })
  await until(() => poolStatus(memoryPool()).waiting.length === 1)
  const notice = String(said.mock.calls[0]?.[0])
  expect(notice).toContain('9 GB of the machine')
  expect(notice).toContain('its limit is 24 GB')
  expect(notice).toMatch(/scenario run \(pid \d+, since .+\) in the main checkout: 18 GB \(limit 48 GB\)/u)
  first.state.finish()
  await until(() => third.state.granted)
  second.state.finish()
  third.state.finish()
  await Promise.all([first.settled, second.settled, third.settled])
})

it('two repositories claim from one budget', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const held = await hold(repo('pests'), 20)
  const other = claim(repo('other'), cap(10), { operation: 'test' })
  await until(() => poolStatus(memoryPool()).waiting.length === 1)
  expect(other.state.granted).toBe(false)
  held.release()
  await until(() => other.state.granted)
  other.state.finish()
  await other.settled
})

it('a launch inside a wrapper claims its whole cap itself; the wrapper claims nothing', async () => {
  const ws = repo()
  const pool = repositoryPool(ws, { slots: 2, source: 'engine.slots' })
  await withSlots(ws, 1, { pool, operation: 'render run' }, async (env) => {
    expect(poolStatus(memoryPool()).held).toBe(0)
    const held = await withMemory(ws, cap(6, 4), { env, operation: 'scenario run' }, () =>
      Promise.resolve(poolStatus(memoryPool()).held),
    )
    expect(held).toBe(24 * gib)
  })
})

/** A capped test run in `ws`, as godot-dev's test launches it inside its slot. */
const runTest =
  (ws: ReturnType<typeof repo>) => (env: Readonly<Record<string, string | undefined>>) =>
    withMemory(ws, cap(6), { env, operation: 'test' }, () => Promise.resolve('ran'))

it("a child waiting for memory inside a wrapper waits in memory's queue, not the full slot pool's, and runs when it frees", async () => {
  const ws = repo()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const pool = repositoryPool(ws, { slots: 1, source: 'engine.slots' })
  const memory = await hold(ws, 24, 'scenario run')
  await withSlots(ws, 1, { pool, operation: 'render run' }, async (wrapperEnv) => {
    const child = withSlots(ws, 1, { pool, env: wrapperEnv, operation: 'test' }, runTest(ws))
    await until(() => poolStatus(memoryPool()).waiting.length === 1)
    expect(poolStatus(pool).waiting).toHaveLength(0)
    memory.release()
    expect(await child).toBe('ran')
  })
})

it('a run holding the whole GPU and waiting for memory is granted when the memory holder exits', async () => {
  const ws = repo()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const memory = await hold(ws, 24, 'scenario run')
  let ran = false
  const timed = withGpu(ws, 'gpu', { timed: true, operation: 'engine run' }, (env) =>
    withMemory(ws, cap(6), { env, operation: 'engine run' }, () => {
      ran = true
      return Promise.resolve()
    }),
  )
  await until(() => poolStatus(memoryPool()).waiting.length === 1)
  expect(poolStatus(gpuPool()).held).toBe(gpuPool().size)
  memory.release()
  await timed
  expect(ran).toBe(true)
})

it('a launch inside a memory claim that would queue for the GPU fails RESOURCE_BUSY at once', async () => {
  const ws = repo()
  const gpu = await takeSlots(ws, 2, { pool: gpuPool(), operation: 'scenario run' })
  const started = performance.now()
  const nested = withMemory(ws, cap(6), { operation: 'engine run' }, (env) =>
    withGpu(ws, 'gpu', { env, waitMs: 60_000, operation: 'render' }, () => Promise.resolve()),
  )
  await expect(nested).rejects.toMatchObject({ code: 'RESOURCE_BUSY' })
  expect(performance.now() - started).toBeLessThan(5000)
  gpu.release()
})

it("a dead holder's memory is free at the next try", async () => {
  const ws = repo()
  const { pid } = Bun.spawnSync(['true'])
  writeHolder({ pid, identity: 'gone', slots: 26 * gib })
  await expect(withMemory(ws, cap(6), { waitMs: 0 }, () => Promise.resolve('ran'))).resolves.toBe(
    'ran',
  )
})

it('a live holder with a malformed amount holds the whole budget, and doctor shows it', async () => {
  const ws = repo()
  writeHolder({ ...processRecord(process.pid), slots: 'lots' as unknown as number })
  await expect(
    withMemory(ws, cap(1), { waitMs: 0 }, () => Promise.resolve()),
  ).rejects.toMatchObject({ code: 'RESOURCE_BUSY' })
  expect(poolReport(ws, memoryPool())).toMatchObject({
    held: memoryPool().size,
    holders: [{ operation: 'engine run', amount: '26.5 GB' }],
  })
})

it('a later claim that fits does not pass a queued one that does not', async () => {
  const ws = repo()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const test = await hold(ws, 6, 'test')
  const scenario = claim(ws, cap(6, 4), { operation: 'scenario run' })
  await until(() => poolStatus(memoryPool()).waiting.length === 1)
  const later = claim(ws, cap(6), { operation: 'test' })
  await until(() => poolStatus(memoryPool()).waiting.length === 2)
  test.release()
  await until(() => scenario.state.granted)
  expect(later.state.granted).toBe(false)
  scenario.state.finish()
  await until(() => later.state.granted)
  later.state.finish()
  await Promise.all([scenario.settled, later.settled])
})

it('a claim over the whole budget takes all of it, with a note, and runs alone', async () => {
  const ws = repo()
  const grant = await hold(ws, 32, 'scenario run')
  expect(grant.note).toContain('it took all of it, so it runs alone')
  expect(poolStatus(memoryPool()).free).toBe(0)
  grant.release()
})

it('an uncapped run claims nothing, and a budget of 0 claims no memory', async () => {
  const ws = repo()
  const holders = () => Promise.resolve(poolStatus(memoryPool()).holders)
  expect(await withMemory(ws, undefined, {}, holders)).toEqual([])
  process.env['GODOT_DEV_MEMORY_BUDGET_GB'] = '0'
  expect(await withMemory(ws, cap(6), {}, holders)).toMatchObject([
    { slots: 0, budget: { size: 0, off: true } },
  ])
})

it('strict FIFO: once memory frees, a new claim that fits waits for the queued head that also fits', async () => {
  const ws = repo()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const big = await hold(ws, 20, 'scenario run')
  const head = claim(ws, cap(10), { operation: 'test' })
  await until(() => poolStatus(memoryPool()).waiting.length === 1)
  const order: string[] = []
  const noteGrant = async (state: Readonly<{ granted: boolean }>, name: string) => {
    await until(() => state.granted)
    order.push(name)
  }
  const headGranted = noteGrant(head.state, 'head')
  big.release()
  const later = claim(ws, cap(6), { operation: 'gut' })
  await Promise.all([headGranted, noteGrant(later.state, 'later')])
  expect(order).toEqual(['head', 'later'])
  head.state.finish()
  later.state.finish()
  await Promise.all([head.settled, later.settled])
})

it("a caller without a budget of its own judges the pool by its live holders' budget", async () => {
  const ws = repo()
  process.env['GODOT_DEV_MEMORY_BUDGET_GB'] = '16'
  const held = await hold(ws, 16, 'scenario run')
  delete process.env['GODOT_DEV_MEMORY_BUDGET_GB']
  expect(memoryPool().size).toBe(16 * gib)
  await expect(
    withMemory(ws, cap(6), { waitMs: 0 }, () => Promise.resolve()),
  ).rejects.toMatchObject({ code: 'RESOURCE_BUSY' })
  held.release()
})

it('a caller whose budget differs from the live holders’ fails BUDGET_CONFLICT', async () => {
  const ws = repo()
  process.env['GODOT_DEV_MEMORY_BUDGET_GB'] = '16'
  const held = await hold(ws, 6, 'scenario run')
  process.env['GODOT_DEV_MEMORY_BUDGET_GB'] = '26.5'
  await expect(
    withMemory(ws, cap(6), { waitMs: 0 }, () => Promise.resolve()),
  ).rejects.toMatchObject({ code: 'BUDGET_CONFLICT', message: /16 GB.*26\.5 GB|26\.5 GB.*16 GB/u })
  held.release()
  await expect(withMemory(ws, cap(6), {}, () => Promise.resolve('ran'))).resolves.toBe('ran')
})

it('a budget that is not a finite number of gigabytes of at least 0 is refused', () => {
  for (const value of ['Infinity', '-1', 'lots']) {
    process.env['GODOT_DEV_MEMORY_BUDGET_GB'] = value
    expect(() => memoryPool()).toThrow(expect.objectContaining({ code: 'INVALID_ARGUMENT' }))
  }
})

it('a record that is valid JSON but no record is ignored, not thrown on', async () => {
  const ws = repo()
  const holders = join(memoryPool().directory, 'holders')
  mkdirSync(holders, { recursive: true })
  writeFileSync(join(holders, 'null.json'), 'null')
  writeFileSync(join(holders, 'list.json'), '[1, 2]')
  await expect(withMemory(ws, cap(6), { waitMs: 0 }, () => Promise.resolve('ran'))).resolves.toBe(
    'ran',
  )
})

it('a live holder whose record lacks its amount entirely still holds the whole budget', async () => {
  const ws = repo()
  writeHolder({ ...processRecord(process.pid), slots: undefined as unknown as number })
  await expect(
    withMemory(ws, cap(1), { waitMs: 0 }, () => Promise.resolve()),
  ).rejects.toMatchObject({ code: 'RESOURCE_BUSY' })
})

it('a launch joins the queue after every waiter already in it, whatever their clocks say', async () => {
  const ws = repo()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const big = await hold(ws, 20, 'scenario run')
  const waiting = join(memoryPool().directory, 'waiting')
  mkdirSync(waiting, { recursive: true })
  const early = join(waiting, 'early.json')
  const since = new Date(Date.now() + 60_000).toISOString()
  writeFileSync(
    early,
    JSON.stringify({
      ...processRecord(process.pid),
      token: 'early',
      slots: 10 * gib,
      covers: 10 * gib,
      operation: 'test',
      checkout: '/elsewhere',
      job: null,
      since,
    }),
  )
  const later = claim(ws, cap(6), { operation: 'gut' })
  await until(() => poolStatus(memoryPool()).waiting.length === 2)
  big.release()
  await Bun.sleep(600)
  expect(later.state.granted).toBe(false)
  rmSync(early)
  await until(() => later.state.granted)
  later.state.finish()
  await later.settled
})
