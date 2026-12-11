import { mkdirSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import {
  inspectJob,
  newOwner,
  processIdentity,
  readOwner,
  ToolError,
} from '@benfeather-skills/engine-runtime'
import { heartbeatWatches } from '@benfeather-skills/engine-runtime/testing'
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest'
import { z } from 'zod'

import { claim } from '../../src/core/claim.ts'
import { define, execute } from '../../src/core/operations.ts'
import { loadOperations } from '../../src/registry.ts'
import { holdTurn } from '../support/admissions.ts'
import { fixture, inPidNamespaces } from '../support/fixtures.ts'
import { instance } from '../support/shapes.ts'

await loadOperations()

// One fake clock for every beat, the ticket's and the lease's: the beat's interval outlives a test,
// so it must keep its clock.
beforeAll(() =>
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] }),
)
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

inPidNamespaces(
  'a ticket ahead in line from a pid namespace that died is dropped once it goes unbeaten for 30 s',
  async () => {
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
    await vi.advanceTimersByTimeAsync(200)
    skew = 31_000
    await vi.advanceTimersByTimeAsync(100)
    const held = await taken
    expect(readOwner(directory)?.command).toBe('format')
    held.release()
  },
)

inPidNamespaces(
  'a ticket ahead in line that its waiter withdrew is watched no more once the line moves on',
  async () => {
    const directory = lease()
    mkdirSync(`${directory}.queue`, { recursive: true })
    const waiter = { ...newOwner('verify'), pid: 1, identity: processIdentity(1), namespace: '0:1' }
    const ticket = join(`${directory}.queue`, `000000000000001-${waiter.token}.json`)
    writeFileSync(ticket, JSON.stringify(waiter))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const taken = claim(directory, 'format', undefined, 3000)
    await vi.advanceTimersByTimeAsync(100)
    expect(heartbeatWatches.has(ticket)).toBe(true)
    rmSync(ticket)
    await vi.advanceTimersByTimeAsync(100)
    const held = await taken
    expect(heartbeatWatches.has(ticket)).toBe(false)
    held.release()
  },
)

it('a holder whose lease another takes is told so by its lost signal, LEASE_LOST naming the taker, and no signal is sent', async () => {
  const directory = lease()
  const held = await claim(directory, 'verify')
  const kill = vi.spyOn(process, 'kill')
  writeFileSync(join(directory, 'owner.json'), JSON.stringify(newOwner('format')))
  vi.advanceTimersByTime(5_000)
  expect(held.lost.aborted).toBe(true)
  expect(held.lost.reason).toMatchObject({ code: 'LEASE_LOST' })
  expect(instance(Error, held.lost.reason).message).toMatch(
    /^verify lost the checkout lease.*format \(pid /u,
  )
  expect(kill).not.toHaveBeenCalled()
  held.release()
})

it('a run whose lease another takes fails LEASE_LOST, its job failed, while this process serves the next run', async () => {
  define({
    name: 'fixture holder',
    description: 'Lease fixture.',
    schema: z.object({}).strict(),
    exclusive: true,
    job: true,
    handler: ({ signal }) =>
      new Promise((_, reject) => {
        signal.addEventListener('abort', () => {
          reject(new Error('stopped'))
        })
      }),
  })
  define({
    name: 'fixture next',
    description: 'Lease fixture.',
    schema: z.object({}).strict(),
    exclusive: true,
    handler: () => 'done',
  })
  const f = fixture()
  cleanup.push(f.close)
  const directory = join(f.ws.state, 'locks/workspace')
  const running = execute('fixture holder', {}, f.ws.root)
  await vi.advanceTimersByTimeAsync(100)
  writeFileSync(join(directory, 'owner.json'), JSON.stringify(newOwner('format')))
  await vi.advanceTimersByTimeAsync(5_000)
  const result = await running
  expect(result.error).toMatchObject({ code: 'LEASE_LOST' })
  expect(inspectJob(f.ws, String(result.jobId)).state).toBe('failed')
  // The run that took it ends.
  rmSync(directory, { recursive: true, force: true })
  expect((await execute('fixture next', {}, f.ws.root)).data).toBe('done')
})

it('a run that ignores its signal and returns after its lease is taken still fails LEASE_LOST', async () => {
  define({
    name: 'fixture deaf',
    description: 'Lease fixture.',
    schema: z.object({}).strict(),
    exclusive: true,
    handler: async () => {
      await new Promise((resolve) => {
        setTimeout(resolve, 8_000)
      })
      return 'done'
    },
  })
  const f = fixture()
  cleanup.push(f.close)
  const directory = join(f.ws.state, 'locks/workspace')
  const running = execute('fixture deaf', {}, f.ws.root)
  await vi.advanceTimersByTimeAsync(100)
  writeFileSync(join(directory, 'owner.json'), JSON.stringify(newOwner('format')))
  await vi.advanceTimersByTimeAsync(10_000)
  expect((await running).error).toMatchObject({ code: 'LEASE_LOST' })
  rmSync(directory, { recursive: true, force: true })
})

it("a run whose lease another takes fails LEASE_LOST with its handler's details, selected among them, beside the taker's", async () => {
  const selected = { line: 'picked by the change', why: { arena: ['covers'] } }
  define({
    name: 'fixture selecting',
    description: 'Lease fixture.',
    schema: z.object({}).strict(),
    exclusive: true,
    handler: ({ signal }) =>
      new Promise((_, reject) => {
        signal.addEventListener('abort', () => {
          reject(new ToolError('SCENARIOS_FAILED', 'stopped', { selected }))
        })
      }),
  })
  const f = fixture()
  cleanup.push(f.close)
  const directory = join(f.ws.state, 'locks/workspace')
  const running = execute('fixture selecting', {}, f.ws.root)
  await vi.advanceTimersByTimeAsync(100)
  writeFileSync(join(directory, 'owner.json'), JSON.stringify(newOwner('format')))
  await vi.advanceTimersByTimeAsync(5_000)
  expect((await running).error).toMatchObject({
    code: 'LEASE_LOST',
    retryable: true,
    details: { selected, command: 'format' },
  })
  rmSync(directory, { recursive: true, force: true })
})

it('a waiter beats its ticket while it waits, so a waiter in another pid namespace sees it alive', async () => {
  const directory = lease()
  const holder = await claim(directory, 'verify')
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const waiting = claim(directory, 'format', undefined, 3000)
  await vi.advanceTimersByTimeAsync(100)
  const [name] = readdirSync(`${directory}.queue`)
  const ticket = join(`${directory}.queue`, String(name))
  const long = new Date(Date.now() - 10 * 60_000)
  utimesSync(ticket, long, long)
  vi.advanceTimersByTime(5_000)
  expect(statSync(ticket).mtimeMs).toBeGreaterThan(Date.now() - 60_000)
  holder.release()
  await vi.advanceTimersByTimeAsync(100)
  ;(await waiting).release()
})

it('a lease the admission this process runs inside holds is taken as handed over, and kept when let go', async () => {
  const f = fixture()
  cleanup.push(f.close)
  const { ws } = f
  const directory = join(ws.state, 'locks/workspace')
  vi.useRealTimers()
  const parent = await holdTurn(ws, directory, 'scenario run')
  try {
    vi.stubEnv('ENGINE_RUNTIME_ADMISSION', parent.held.env['ENGINE_RUNTIME_ADMISSION'])
    const child = await claim(directory, 'engine run')
    expect(child.handedOver).toBe(true)
    child.release()
    expect(readOwner(directory)?.command).toBe('scenario run')
  } finally {
    vi.unstubAllEnvs()
    await parent.release()
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] })
  }
})
