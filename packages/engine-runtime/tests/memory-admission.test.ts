// The machine's engine memory as admission claims it: one budget across repositories, a strict
// first-come queue, holders read through a schema, and the budget every record carries.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import {
  gpuPool,
  memoryPool,
  poolReport,
  poolStatus,
  type Caller,
  type Engine,
  gib,
  ownEnv,
  protocol,
  stamped,
} from '../src/index.ts'
import { processRecord } from '../src/process-record.ts'
import type { SlotHolder } from '../src/slot-holder.ts'
import { caller, headless, hold, rootRun } from './admission-support.ts'
import { checkout, until } from './fixtures.ts'

const closing: (() => void)[] = []
beforeEach(() => {
  // The incident's host: 30.5 GB of RAM less the 4 GB reserve.
  ownEnv()['ENGINE_RUNTIME_MEMORY_BUDGET_GB'] = '26.5'
})
afterEach(() => {
  delete ownEnv()['ENGINE_RUNTIME_MEMORY_BUDGET_GB']
  vi.restoreAllMocks()
  for (const close of closing.splice(0)) close()
})

/**
 * A checkout closed after the test.
 * @param name - The checkout folder's name.
 * @returns The checkout.
 */
function repo(name?: string) {
  const made = checkout(name)
  closing.push(made.close)
  return made.ws
}

/**
 * A root caller with the process's budget as it stands, slots to spare, waiting `waitMs`.
 * @param waitMs - Its wait's limit.
 * @returns The caller.
 */
const root = (waitMs = 60_000): Caller => ({
  ...caller({ rest: { waitMs } }),
  env: { ...ownEnv(), ENGINE_RUNTIME_SLOTS: '16', ENGINE_RUNTIME_GPU_SLOTS: '2' },
})

/**
 * `copies` engines claiming `gb` each.
 * @param gb - Each engine's claim, in GB.
 * @param copies - How many engines.
 * @returns The engines.
 */
const engines = (gb: number, copies = 1): Engine[] =>
  Array.from({ length: copies }, () => headless(gb))

/**
 * A run of `copies` engines of `gb` each for `operation`, held until released.
 * @param ws - The checkout.
 * @param gb - Each engine's claim, in GB.
 * @param operation - The run's operation.
 * @param copies - How many engines.
 * @returns The holding.
 */
const claim = (ws: ReturnType<typeof repo>, gb: number, operation = 'test', copies = 1) =>
  hold(ws, rootRun(operation, engines(gb, copies), root()))

/**
 * A run of one `gb` engine that takes what is free or fails at once.
 * @param ws - The checkout.
 * @param gb - The engine's claim, in GB.
 * @returns The holding.
 */
const tryClaim = (ws: ReturnType<typeof repo>, gb: number) =>
  hold(ws, rootRun('test', engines(gb), root(0)))

/**
 * A holder record of the memory pool, written as another process would.
 * @param record - The record's fields.
 */
function writeHolder(
  record: { readonly [K in keyof SlotHolder]?: unknown } & Pick<SlotHolder, 'pid' | 'identity'>,
) {
  const holders = join(memoryPool().directory, 'holders')
  mkdirSync(holders, { recursive: true })
  const full = { token: 'other', covers: 0, operation: 'engine run', checkout: '/elsewhere' }
  writeFileSync(
    join(holders, 'other.json'),
    JSON.stringify(stamped({ ...full, job: null, since: new Date().toISOString(), ...record })),
  )
}

it('the incident: a 24 GB scenario waits behind two 6 GB tests, naming both, and runs once they end', async () => {
  const ws = repo()
  const said = vi.spyOn(console, 'error').mockImplementation(() => {})
  const tests = [claim(ws, 6, 'test'), claim(ws, 6, 'gut')]
  await Promise.all(tests.map((test) => test.ready))
  const scenario = claim(ws, 6, 'scenario run', 4)
  await until(() => poolStatus(memoryPool()).waiting.length === 1)
  expect(scenario.granted()).toBe(false)
  const notice = said.mock.calls.map(String).find((call) => call.includes('engine memory'))
  expect(notice).toContain("24 GB of the machine's 26.5 GB engine memory")
  expect(notice).toMatch(/test \(pid \d+, since .+\) in the main checkout: 6 GB/u)
  expect(notice).toMatch(/gut \(pid \d+, since .+\) in the main checkout: 6 GB/u)
  await Promise.all(tests.map((test) => test.release()))
  await scenario.ready
  await scenario.release()
  expect(poolStatus(memoryPool()).held).toBe(0)
})

it('two repositories claim from one budget', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const held = claim(repo('pests'), 20)
  await held.ready
  const other = claim(repo('other'), 10)
  await until(() => poolStatus(memoryPool()).waiting.length === 1)
  expect(other.granted()).toBe(false)
  await held.release()
  await other.ready
  await other.release()
})

it('a run holding the whole GPU and waiting for memory is granted when the memory holder exits', async () => {
  const ws = repo()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const memory = claim(ws, 24, 'scenario run')
  await memory.ready
  const timed = hold(ws, {
    ...rootRun('engine run', engines(6), root()),
    render: 'gpu',
    timed: true,
  })
  await until(() => poolStatus(memoryPool()).waiting.length === 1)
  expect(poolStatus(gpuPool()).held).toBe(gpuPool().size)
  await memory.release()
  await timed.ready
  await timed.release()
})

it("a dead holder's memory is free at the next try", async () => {
  const ws = repo()
  const { pid } = Bun.spawnSync(['true'])
  writeHolder({ pid, identity: 'gone', slots: 26 * gib })
  const run = tryClaim(ws, 6)
  await expect(run.ready).resolves.toMatchObject({ waitedMs: 0 })
  await run.release()
})

it('a live holder with a malformed amount holds the whole budget, and doctor shows it', async () => {
  const ws = repo()
  writeHolder({ ...processRecord(process.pid), slots: 'lots' })
  await expect(tryClaim(ws, 1).ready).rejects.toMatchObject({ code: 'RESOURCE_BUSY' })
  expect(poolReport(ws, memoryPool())).toMatchObject({
    held: memoryPool().size,
    holders: [{ operation: 'engine run', amount: '26.5 GB' }],
  })
})

it('a later claim that fits does not pass a queued one that does not', async () => {
  const ws = repo()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const test = claim(ws, 6, 'test')
  await test.ready
  const scenario = claim(ws, 6, 'scenario run', 4)
  await until(() => poolStatus(memoryPool()).waiting.length === 1)
  const later = claim(ws, 6, 'test')
  await until(() => poolStatus(memoryPool()).waiting.length === 2)
  await test.release()
  await scenario.ready
  expect(later.granted()).toBe(false)
  await scenario.release()
  await later.ready
  await later.release()
})

it('a claim over the whole budget takes all of it, with a note, and runs alone', async () => {
  const ws = repo()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const grant = claim(ws, 32, 'scenario run')
  expect((await grant.ready).note).toContain('it took all of it, so it runs alone')
  expect(poolStatus(memoryPool()).free).toBe(0)
  await grant.release()
})

it('a budget of 0 turns admission off: a run claims no memory, its record saying so', async () => {
  const ws = repo()
  ownEnv()['ENGINE_RUNTIME_MEMORY_BUDGET_GB'] = '0'
  const run = claim(ws, 6)
  await run.ready
  expect(poolStatus(memoryPool()).holders).toMatchObject([
    { slots: 0, budget: { size: 0, off: true } },
  ])
  await run.release()
})

it('strict FIFO: once memory frees, a new claim that fits waits for the queued head that also fits', async () => {
  const ws = repo()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const big = claim(ws, 20, 'scenario run')
  await big.ready
  const head = claim(ws, 10, 'test')
  await until(() => poolStatus(memoryPool()).waiting.length === 1)
  const order: string[] = []
  const noteGrant = async (granted: Promise<unknown>, name: string) => {
    await granted
    order.push(name)
  }
  const headGranted = noteGrant(head.ready, 'head')
  await big.release()
  const later = claim(ws, 6, 'gut')
  await Promise.all([headGranted, noteGrant(later.ready, 'later')])
  expect(order).toEqual(['head', 'later'])
  await Promise.all([head.release(), later.release()])
})

it("a caller without a budget of its own judges the pool by its live holders' budget", async () => {
  const ws = repo()
  ownEnv()['ENGINE_RUNTIME_MEMORY_BUDGET_GB'] = '16'
  const held = claim(ws, 16, 'scenario run')
  await held.ready
  delete ownEnv()['ENGINE_RUNTIME_MEMORY_BUDGET_GB']
  expect(memoryPool().size).toBe(16 * gib)
  await expect(tryClaim(ws, 6).ready).rejects.toMatchObject({ code: 'RESOURCE_BUSY' })
  await held.release()
})

it('a caller whose budget differs from the live holders’ fails BUDGET_CONFLICT', async () => {
  const ws = repo()
  ownEnv()['ENGINE_RUNTIME_MEMORY_BUDGET_GB'] = '16'
  const held = claim(ws, 6, 'scenario run')
  await held.ready
  ownEnv()['ENGINE_RUNTIME_MEMORY_BUDGET_GB'] = '26.5'
  await expect(tryClaim(ws, 6).ready).rejects.toMatchObject({
    code: 'BUDGET_CONFLICT',
    message: /16 GB.*26\.5 GB|26\.5 GB.*16 GB/u,
  })
  await held.release()
  const after = tryClaim(ws, 6)
  await after.ready
  await after.release()
})

it('a budget that is not a finite number of gigabytes of at least 0 is refused', () => {
  for (const value of ['Infinity', '-1', 'lots']) {
    ownEnv()['ENGINE_RUNTIME_MEMORY_BUDGET_GB'] = value
    expect(() => memoryPool()).toThrow(expect.objectContaining({ code: 'INVALID_ARGUMENT' }))
  }
})

it('a record that is valid JSON but no record is ignored, not thrown on', async () => {
  const ws = repo()
  const holders = join(memoryPool().directory, 'holders')
  mkdirSync(holders, { recursive: true })
  writeFileSync(join(holders, 'null.json'), 'null')
  writeFileSync(join(holders, 'list.json'), '[1, 2]')
  const run = tryClaim(ws, 6)
  await expect(run.ready).resolves.toMatchObject({ waitedMs: 0 })
  await run.release()
})

it('a live holder whose record lacks its amount entirely still holds the whole budget', async () => {
  const ws = repo()
  writeHolder({ ...processRecord(process.pid), slots: undefined })
  await expect(tryClaim(ws, 1).ready).rejects.toMatchObject({ code: 'RESOURCE_BUSY' })
})

it('a launch joins the queue after every waiter already in it, whatever their clocks say', async () => {
  const ws = repo()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const big = claim(ws, 20, 'scenario run')
  await big.ready
  const waiting = join(memoryPool().directory, 'waiting')
  mkdirSync(waiting, { recursive: true })
  const early = join(waiting, 'early.json')
  const since = new Date(Date.now() + 60_000).toISOString()
  writeFileSync(
    early,
    JSON.stringify({
      protocol,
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
  const later = claim(ws, 6, 'gut')
  await until(() => poolStatus(memoryPool()).waiting.length === 2)
  await big.release()
  await Bun.sleep(600)
  expect(later.granted()).toBe(false)
  rmSync(early)
  await later.ready
  await later.release()
})

it("the player's launch passes a full pool and its queue at once, and counts against the pool (#437)", async () => {
  const ws = repo()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  // The incident: 25 of the 26.5 GB claimed, an agent's 3 GB queued.
  const held = [claim(ws, 3), claim(ws, 3), claim(ws, 16, 'blender-cli run'), claim(ws, 3)]
  await Promise.all(held.map((h) => h.ready))
  const queued = claim(ws, 3, 'setup')
  await until(() => poolStatus(memoryPool()).waiting.length === 1)
  const player = root(0)
  const play = hold(
    ws,
    rootRun('import', engines(3), {
      ...player,
      env: { ...player.env, ENGINE_RUNTIME_PLAYER: '1' },
    }),
  )
  await play.ready
  expect(poolStatus(memoryPool()).held).toBe(28 * gib)
  expect(queued.granted()).toBe(false)
  await play.release()
  // oxlint-disable-next-line eslint/no-await-in-loop -- one at a time: each ends before the next is looked at
  for (const h of held) await h.release()
  await queued.ready
  await queued.release()
})
