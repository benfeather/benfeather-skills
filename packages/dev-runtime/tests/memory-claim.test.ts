// The claim a capped run takes of the machine's engine memory, apart from its limit (memory-lease.ts).
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { memoryLimit, memoryPool, poolReport, poolStatus, withMemory } from '../src/index.ts'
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
  const light = memoryLimit(8, 3, { setting: 'engine.memoryGB', owner: 'godot-dev', claimGB: 3 })
  const release = Promise.withResolvers<void>()
  const runs = [1, 2, 3].map(() =>
    withMemory(made.ws, light, { operation: 'scenario run' }, () => release.promise),
  )
  await until(() => poolStatus(memoryPool()).waiting.length === 1)
  const holder = { amount: '9 GB', limit: '24 GB' }
  expect(poolReport(made.ws, memoryPool())).toMatchObject({ holders: [holder, holder] })
  expect(String(said.mock.calls[0]?.[0])).toMatch(
    /9 GB of the machine.+its limit is 24 GB.+in the main checkout: 18 GB \(limit 48 GB\)/u,
  )
  release.resolve()
  await Promise.all(runs)
  expect(poolStatus(memoryPool()).held).toBe(0)
})
