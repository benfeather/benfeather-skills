// The claim an engine takes of the machine's engine memory, apart from its limit.
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { memoryPool, poolReport, poolStatus, type Engine } from '../src/index.ts'
import { gib } from '../src/memory.ts'
import { caller, hold, rootRun } from './admission-support.ts'
import { checkout, until } from './fixtures.ts'

const made = checkout()
beforeEach(() => {
  // The issue's host: 30.5 GB of RAM less the 4 GB reserve.
  process.env['GODOT_DEV_MEMORY_BUDGET_GB'] = '26.5'
})
afterEach(() => {
  delete process.env['GODOT_DEV_MEMORY_BUDGET_GB']
  vi.restoreAllMocks()
  made.close()
})

it('runs claim what they are expected to use, so two whose limits pass the budget run together', async () => {
  const said = vi.spyOn(console, 'error').mockImplementation(() => {})
  // A 3-copy headless scenario under an 8 GB limit a copy, expected to hold 3 GB a copy.
  const copy: Engine = {
    render: 'headless',
    memory: { claimBytes: 3 * gib, limitBytes: 8 * gib, setting: 'engine.memoryGB' },
  }
  const root = {
    ...caller({ rest: { waitMs: 60_000 } }),
    env: { GODOT_DEV_SLOTS: '16', GODOT_DEV_MEMORY_BUDGET_GB: '26.5' },
  }
  const runs = [1, 2, 3].map(() => hold(made.ws, rootRun('scenario run', [copy, copy, copy], root)))
  await until(() => poolStatus(memoryPool()).waiting.length === 1)
  const holder = { amount: '9 GB', limit: '24 GB' }
  expect(poolReport(made.ws, memoryPool())).toMatchObject({ holders: [holder, holder] })
  expect(String(said.mock.calls[0]?.[0])).toMatch(
    /9 GB of the machine.+its limit is 24 GB.+in the main checkout: 18 GB \(limit 48 GB\)/u,
  )
  await Promise.all(runs.slice(0, 2).map((run) => run.ready))
  await Promise.all(runs.slice(0, 2).map((run) => run.release()))
  await runs[2]?.ready
  await runs[2]?.release()
  expect(poolStatus(memoryPool()).held).toBe(0)
})
