import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { expect, it } from 'vitest'

import { gib, localMachine, memoryPool } from '../src/index.ts'
import { fakeMachine } from '../src/testing.ts'
import { checkout, until } from './fixtures.ts'

it("this machine reads its card once a process, and keeps a started process's records", async () => {
  const machine = localMachine()
  const card = machine.card()
  expect(machine.card()).toBe(card)
  const { memoryBytes } = await card
  expect(memoryBytes === undefined || memoryBytes > 0).toBe(true)
  const { ws, close } = checkout()
  try {
    const record = join(ws.root, 'holder.json')
    writeFileSync(record, '{}')
    const started = Bun.spawn(['true'])
    await started.exited
    // The process has exited, so its keeper removes its record at once.
    machine.keepHeld(started.pid, [record])
    await until(() => !existsSync(record))
  } finally {
    close()
  }
})

it('a fake machine with no readings has no memory available, and the card it is given', async () => {
  const machine = fakeMachine({ pools: '/pools', availableGB: [], cardGB: 8 })
  expect(machine.memory.available()).toBe(0)
  expect((await machine.card()).memoryBytes).toBe(8 * gib)
})

it("a fake machine's card is 16 GB unless given, and a memory claim with no limit names none", async () => {
  expect((await fakeMachine({ pools: '/pools' }).card()).memoryBytes).toBe(16 * gib)
  const pool = memoryPool(undefined, {
    root: '/pools',
    limits: { memoryBudgetGB: { value: 8, source: 'memoryBudgetGB in the test config' } },
  })
  expect(pool.wanted(gib)).not.toContain('its limit')
})
