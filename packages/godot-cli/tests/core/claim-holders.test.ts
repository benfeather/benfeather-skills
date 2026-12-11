import { rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { inspectJob, newOwner, readOwner, ToolError } from '@benfeather-skills/engine-runtime'
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest'
import { z } from 'zod'

import { claim } from '../../src/core/claim.ts'
import { define } from '../../src/core/operations.ts'
import { holdTurn } from '../support/admissions.ts'
import { fixture } from '../support/fixtures.ts'
import { execute } from '../support/in-process.ts'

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

it('a holder whose lease another takes is told so by its lost signal, LEASE_LOST naming the taker, and no signal is sent', async () => {
  const directory = lease()
  const held = await claim(directory, 'verify')
  const kill = vi.spyOn(process, 'kill')
  writeFileSync(join(directory, 'owner.json'), JSON.stringify(newOwner('format')))
  vi.advanceTimersByTime(5_000)
  expect(held.lost.aborted).toBe(true)
  expect(held.lost.reason).toMatchObject({ code: 'LEASE_LOST' })
  expect(held.lost.reason).toHaveProperty(
    'message',
    expect.stringMatching(/^verify lost the checkout lease.*format \(pid /u),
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
