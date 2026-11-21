import type * as os from 'node:os'

import { afterEach, expect, it, vi } from 'vitest'

import { memoryLimit, memoryPool, poolStatus, takeSlots, withMemory } from '../src/index.ts'
import { gib } from '../src/memory.ts'
import { checkout, until } from './fixtures.ts'

const host = vi.hoisted(() => ({ ram: 0 }))
vi.mock('node:os', async (original) => ({
  ...(await original<typeof os>()),
  totalmem: () => host.ram,
}))

const closing: (() => void)[] = []
afterEach(() => {
  delete process.env['GODOT_DEV_MEMORY_BUDGET_GB']
  vi.restoreAllMocks()
  for (const close of closing.splice(0)) close()
})

/** A checkout closed after the test. */
function repo() {
  const made = checkout()
  closing.push(made.close)
  return made.ws
}

/** A claim of `gb` held until released, judged by `budget` gigabytes (unset: none of its own). */
function hold(ws: ReturnType<typeof repo>, gb: number, budget?: string) {
  if (budget === undefined) delete process.env['GODOT_DEV_MEMORY_BUDGET_GB']
  else process.env['GODOT_DEV_MEMORY_BUDGET_GB'] = budget
  return takeSlots(ws, gb * gib, { pool: memoryPool(), operation: 'scenario run', waitMs: 0 })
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
  first.release()
})

it('a budget of 0 is a mode of the whole pool: it conflicts with a pool judged by a budget', async () => {
  host.ram = 32 * gib
  const ws = repo()
  const held = await hold(ws, 26)
  const cap = memoryLimit(6, 1, { setting: 'engine.memoryGB', owner: 'godot-dev' })
  const run = () => withMemory(ws, cap, { waitMs: 0 }, () => Promise.resolve('ran'))
  process.env['GODOT_DEV_MEMORY_BUDGET_GB'] = '0'
  await expect(run()).rejects.toMatchObject({ code: 'BUDGET_CONFLICT' })
  held.release()
  const off = await hold(ws, 6, '0')
  expect(off.note).toBeUndefined()
  await expect(hold(ws, 6, '26.5')).rejects.toMatchObject({ code: 'BUDGET_CONFLICT' })
  const adopted = await hold(ws, 6)
  expect(adopted.note).toBeUndefined()
  adopted.release()
  off.release()
})

it('a caller without a budget settles it under the lock, after a caller with one took memory', async () => {
  host.ram = 32 * gib
  const ws = repo()
  const pool = memoryPool()
  const held = await hold(ws, 6, '16')
  delete process.env['GODOT_DEV_MEMORY_BUDGET_GB']
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const late = takeSlots(ws, 20 * gib, { pool, operation: 'blender run' })
  await until(() => poolStatus(memoryPool()).waiting.length === 1)
  held.release()
  const grant = await late
  expect(grant.note).toContain("more than the pool's 16 GB")
  expect(poolStatus(memoryPool()).holders).toMatchObject([{ slots: 16 * gib }])
  grant.release()
})
