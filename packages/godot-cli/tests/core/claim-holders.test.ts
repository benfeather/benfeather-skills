import { mkdirSync, readdirSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { newOwner, processIdentity, readOwner } from 'dev-runtime'
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest'

import { claim } from '../../src/core/claim.ts'
import { handedOver } from '../../src/core/handed-over.ts'
import { fixture } from '../support/fixtures.ts'

// One fake clock for every beat, the ticket's and the lease's: the beat's interval outlives a test,
// so it must keep its clock.
beforeAll(() => vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] }))
afterAll(() => vi.useRealTimers())

const cleanup: (() => void)[] = []
afterEach(() => {
  vi.restoreAllMocks()
  for (const close of cleanup.splice(0).toReversed()) close()
})
function lease(): string {
  const f = fixture()
  cleanup.push(f.close)
  return join(f.ws.state, 'locks/workspace')
}

it('a ticket ahead in line from a pid namespace that died is dropped once it goes unbeaten for 30 s', async () => {
  const directory = lease()
  mkdirSync(`${directory}.queue`, { recursive: true })
  // Pid 1 answers kill(pid, 0) with EPERM here, as a dead namespace's pid can: it reads alive.
  const dead = { ...newOwner('verify'), pid: 1, identity: processIdentity(1), namespace: '0:1' }
  writeFileSync(
    join(`${directory}.queue`, `000000000000001-${dead.token}.json`),
    JSON.stringify(dead),
  )
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const now = performance.now.bind(performance)
  let skew = 0
  vi.spyOn(performance, 'now').mockImplementation(() => now() + skew)
  const taken = claim(directory, 'format', undefined, 3000)
  await Bun.sleep(200)
  skew = 31_000
  const held = await taken
  expect(readOwner(directory)?.command).toBe('format')
  held.release()
})

it('a holder whose lease another takes ends its run as SIGTERM would, saying why', async () => {
  const directory = lease()
  const held = await claim(directory, 'verify')
  const kill = vi.spyOn(process, 'kill').mockImplementation(() => true)
  const said = vi.spyOn(console, 'error').mockImplementation(() => {})
  writeFileSync(join(directory, 'owner.json'), JSON.stringify(newOwner('format')))
  vi.advanceTimersByTime(5_000)
  expect(kill).toHaveBeenCalledWith(process.pid, 'SIGTERM')
  expect(said).toHaveBeenCalledWith(expect.stringMatching(/^verify lost the checkout lease/u))
  held.release()
})

it('a waiter beats its ticket while it waits, so a waiter in another pid namespace sees it alive', async () => {
  const directory = lease()
  const holder = await claim(directory, 'verify')
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const waiting = claim(directory, 'format', undefined, 3000)
  await Bun.sleep(100)
  const [name] = readdirSync(`${directory}.queue`)
  const ticket = join(`${directory}.queue`, String(name))
  const long = new Date(Date.now() - 10 * 60_000)
  utimesSync(ticket, long, long)
  vi.advanceTimersByTime(5_000)
  expect(statSync(ticket).mtimeMs).toBeGreaterThan(Date.now() - 60_000)
  holder.release()
  ;(await waiting).release()
})

it('a lease handed over from a parent in another pid namespace is held while its heartbeat is fresh', () => {
  const directory = lease()
  mkdirSync(directory, { recursive: true })
  const parent = { ...newOwner('scenario run'), pid: 2147483647, namespace: '0:1' }
  writeFileSync(join(directory, 'owner.json'), JSON.stringify(parent))
  expect(handedOver(directory, { GODOT_DEV_LEASE_HELD: parent.token })).toBe(true)
})
