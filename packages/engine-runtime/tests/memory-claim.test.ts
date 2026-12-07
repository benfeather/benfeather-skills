// The claim an engine takes of the machine's engine memory, apart from its limit.
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { memoryPool, poolReport, poolStatus, type Engine } from '../src/index.ts'
import { gib } from '../src/memory.ts'
import { ownEnv } from '../src/own-env.ts'
import { caller, hold, rootRun } from './admission-support.ts'
import { checkout, until } from './fixtures.ts'

const made = checkout()
beforeEach(() => {
  // The issue's host: 30.5 GB of RAM less the 4 GB reserve.
  ownEnv()['ENGINE_RUNTIME_MEMORY_BUDGET_GB'] = '26.5'
})
afterEach(() => {
  delete ownEnv()['ENGINE_RUNTIME_MEMORY_BUDGET_GB']
  vi.restoreAllMocks()
  made.close()
})

it('runs claim what they are expected to use, so two whose limits pass the budget run together', async () => {
  // The wait's own messages go to stderr; what each run claims is read from the pool's report.
  vi.spyOn(console, 'error').mockImplementation(() => {})
  // A 3-copy headless scenario under an 8 GB limit a copy, expected to hold 3 GB a copy.
  const copy: Engine = {
    render: 'headless',
    memory: { claimBytes: 3 * gib, limitBytes: 8 * gib, setting: 'engine.memoryGB' },
  }
  const root = {
    ...caller({ rest: { waitMs: 60_000 } }),
    env: { ENGINE_RUNTIME_SLOTS: '16', ENGINE_RUNTIME_MEMORY_BUDGET_GB: '26.5' },
  }
  const runs = [1, 2, 3].map(() => hold(made.ws, rootRun('scenario run', [copy, copy, copy], root)))
  try {
    await until(() => poolStatus(memoryPool()).waiting.length === 1)
    const run = { amount: '9 GB', limit: '24 GB' }
    expect(poolReport(made.ws, memoryPool())).toMatchObject({
      holders: [run, run],
      waiting: [run],
    })
    await Promise.all(runs.slice(0, 2).map((held) => held.release()))
    await runs[2]?.ready
  } finally {
    await Promise.allSettled(runs.map((held) => held.release()))
  }
  expect(poolStatus(memoryPool()).held).toBe(0)
})
