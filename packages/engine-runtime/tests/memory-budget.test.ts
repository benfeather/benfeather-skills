import type * as os from 'node:os'

import { afterEach, expect, it, vi } from 'vitest'

import { memoryPool, poolStatus, type Admission } from '../src/index.ts'
import { gib } from '../src/memory.ts'
import { ownEnv } from '../src/own-env.ts'
import { caller, hold as admitHeld, headless, rootRun, type Holding } from './admission-support.ts'
import { checkout, until } from './fixtures.ts'

const host = vi.hoisted(() => ({ ram: 0 }))
vi.mock('node:os', async (original) => ({
  ...(await original<typeof os>()),
  totalmem: () => host.ram,
}))

const closing: (() => void)[] = []
afterEach(() => {
  delete ownEnv()['ENGINE_RUNTIME_MEMORY_BUDGET_GB']
  vi.restoreAllMocks()
  for (const close of closing.splice(0)) close()
})

/**
 * A checkout closed after the test.
 * @returns The checkout.
 */
function repo() {
  const made = checkout()
  closing.push(made.close)
  return made.ws
}

/**
 * An engine claiming `gb` held until released, judged by `budget` gigabytes (unset: none of its
 * own), waiting `waitMs`.
 * @param ws - The checkout.
 * @param gb - The engine's claim, in GB.
 * @param budget - The memory budget, if one is set.
 * @param waitMs - Its wait's limit.
 * @returns The holding.
 */
function claim(ws: ReturnType<typeof repo>, gb: number, budget?: string, waitMs = 0): Holding {
  const env = budget === undefined ? {} : { ENGINE_RUNTIME_MEMORY_BUDGET_GB: budget }
  const root = { ...caller({ rest: { waitMs } }), env: { ENGINE_RUNTIME_SLOTS: '16', ...env } }
  return admitHeld(ws, rootRun('scenario run', [headless(gb)], root))
}

/**
 * `claim`'s admission once granted, and its release.
 * @param ws - The checkout.
 * @param gb - The engine's claim, in GB.
 * @param budget - The memory budget, if one is set.
 * @returns The holding, granted.
 */
async function hold(ws: ReturnType<typeof repo>, gb: number, budget?: string) {
  const holding = claim(ws, gb, budget)
  const held: Admission = await holding.ready
  return { note: held.note, release: holding.release }
}

it('the budget is RAM less the 4 GB reserve, however small the host', () => {
  host.ram = 6 * gib
  expect(memoryPool()).toMatchObject({ size: 2 * gib, source: '6 GB of RAM less 4 GB' })
})

it('a host with no more RAM than the reserve has 0 usable bytes, and says so', () => {
  for (const gb of [4, 3]) {
    host.ram = gb * gib
    const pool = memoryPool()
    expect(pool.size).toBe(0)
    expect(pool.source).toContain('every capped run runs alone')
  }
})

it('on a host with no more RAM than the reserve, every capped run runs alone', async () => {
  host.ram = 4 * gib
  const ws = repo()
  const first = await hold(ws, 1)
  expect(first.note).toContain('it took all of it, so it runs alone')
  await expect(hold(ws, 1)).rejects.toMatchObject({ code: 'RESOURCE_BUSY' })
  await first.release()
})

it('a budget of 0 is a mode of the whole pool: it conflicts with a pool judged by a budget', async () => {
  host.ram = 32 * gib
  const ws = repo()
  const held = await hold(ws, 26)
  await expect(hold(ws, 6, '0')).rejects.toMatchObject({ code: 'BUDGET_CONFLICT' })
  await held.release()
  const off = await hold(ws, 6, '0')
  expect(off.note).toBeUndefined()
  await expect(hold(ws, 6, '26.5')).rejects.toMatchObject({ code: 'BUDGET_CONFLICT' })
  const adopted = await hold(ws, 6)
  expect(adopted.note).toBeUndefined()
  await adopted.release()
  await off.release()
})

it('a caller without a budget settles it under the lock, after a caller with one took memory', async () => {
  host.ram = 32 * gib
  const ws = repo()
  const held = await hold(ws, 6, '16')
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const late = claim(ws, 20, undefined, 60_000)
  await until(() => poolStatus(memoryPool()).waiting.length === 1)
  await held.release()
  const grant = await late.ready
  expect(grant.note).toContain("more than the pool's 16 GB")
  expect(poolStatus(memoryPool()).holders).toMatchObject([{ slots: 16 * gib }])
  await late.release()
})
