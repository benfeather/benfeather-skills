import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'

import { atomicJson, Job, isAbandoned, mutex, readOwner } from 'dev-runtime'
import { afterEach, expect, it, vi } from 'vitest'

import { claim, lease, leaseHandover, leaseHolder } from '../../src/core/locks.ts'
import { fixture, restoreEnv } from '../support/fixtures.ts'

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const close of cleanup.splice(0).toReversed()) close()
})
function setup() {
  const f = fixture()
  cleanup.push(f.close)
  return f
}

it('a busy lease fails plainly, naming its owner, and its holder can be named while it waits', async () => {
  const f = setup()
  const directory = join(f.ws.state, 'locks/workspace')
  expect(leaseHolder(directory)).toBeNull()
  const release = await lease(directory, 'verify')
  cleanup.push(release)
  const error = await lease(directory, 'scenario run').catch((e: unknown) => e)
  expect(error).toMatchObject({ code: 'RESOURCE_BUSY' })
  const message = (error as Error).message
  expect(message).toStartWith('scenario run failed and did nothing: verify (pid ')
  expect(message).toContain('run scenario run again')
  expect(leaseHolder(directory)).toStartWith(`verify (pid ${process.pid}`)
})

it('a lease held by a running job names the job, and the advice waits on it', async () => {
  const f = setup()
  const directory = join(f.ws.state, 'locks/workspace')
  const job = new Job(f.ws, 'verify', {})
  // Another job of this process, of another operation, is not the holder's.
  const other = new Job(f.ws, 'test', {})
  const release = await lease(directory, "git commit's gate (verify)")
  cleanup.push(
    () => {
      job.finish('passed', null)
    },
    () => {
      other.finish('passed', null)
    },
    release,
  )
  expect(leaseHolder(directory)).toContain(`, job ${job.record.id}) holds the lease`)
  const error = await lease(directory, 'scenario run').catch((e: unknown) => e)
  expect((error as Error).message).toContain(`Wait for it with godot-dev job wait ${job.record.id}`)
})

it("a child handed its parent's lease takes it at once, and leaves it held", async () => {
  const f = fixture()
  cleanup.push(f.close)
  const directory = join(f.ws.state, 'locks/workspace')
  const release = await lease(directory, 'merge')
  const handover = leaseHandover(directory)
  expect(handover['GODOT_DEV_LEASE_HELD']).toBeTruthy()
  const saved = process.env['GODOT_DEV_LEASE_HELD']
  process.env['GODOT_DEV_LEASE_HELD'] = handover['GODOT_DEV_LEASE_HELD']
  try {
    const inner = await lease(directory, 'import')
    inner()
    expect(existsSync(directory)).toBe(true)
  } finally {
    restoreEnv('GODOT_DEV_LEASE_HELD', saved)
    release()
  }
  expect(leaseHandover(directory)).toEqual({})
})

it('a lease set down frees the checkout and is taken back under its owner; a handed-over one is never set down', async () => {
  const f = fixture()
  cleanup.push(f.close)
  const directory = join(f.ws.state, 'locks/workspace')
  const outer = await claim(directory, 'merge')
  const token = readOwner(directory)?.token
  outer.setDown()
  expect(leaseHolder(directory)).toBeNull()
  const format = await lease(directory, 'format')
  format()
  await outer.takeBack()
  expect(readOwner(directory)?.token).toBe(token)
  const saved = process.env['GODOT_DEV_LEASE_HELD']
  process.env['GODOT_DEV_LEASE_HELD'] = token
  try {
    // A handed-over lease is the parent's: the child never lets it go.
    const inner = await claim(directory, 'scenario run')
    inner.setDown()
    expect(readOwner(directory)?.token).toBe(token)
    inner.release()
    expect(readOwner(directory)?.token).toBe(token)
  } finally {
    restoreEnv('GODOT_DEV_LEASE_HELD', saved)
    outer.release()
  }
  expect(leaseHolder(directory)).toBeNull()
})

it('a lock its holder released as another looked is gone, not stale, and churn never fails', async () => {
  const f = setup()
  const directory = join(f.ws.state, 'slots/lock')
  // The holder removed it between the looker's reading no owner and its age.
  expect(isAbandoned(directory)).toBe(false)
  let held = 0
  let most = 0
  await Promise.all(
    Array.from({ length: 8 }, async () => {
      for (let round = 0; round < 25; round++) {
        const unlock = await mutex(directory, 'test')
        held++
        most = Math.max(most, held)
        await Bun.sleep(0)
        held--
        unlock()
      }
    }),
  )
  expect(most).toBe(1)
  expect(existsSync(directory)).toBe(false)
})

it('waiters take a lease in the order they asked, past a waiter that died in line', async () => {
  const f = setup()
  const directory = join(f.ws.state, 'locks/workspace')
  const dead = Bun.spawnSync(['true']).pid
  mkdirSync(`${directory}.queue`, { recursive: true })
  atomicJson(join(`${directory}.queue`, '000000000000001-dead.json'), {
    pid: dead,
    identity: '',
    token: 'dead',
    command: 'gone',
    startedAt: '',
  })
  const release = await lease(directory, 'verify', undefined, 10_000)
  const order: string[] = []
  // Each polls every 50 ms from when it asks, so after the release at 105 ms the later waiters'
  // polls (120 ms, 135 ms) come before the first's (150 ms): only the line keeps them in order.
  const waiters = (
    [
      ['smoke', 0],
      ['affected', 20],
      ['hitches', 35],
    ] as const
  ).map(async ([command, at]) => {
    await Bun.sleep(at)
    const done = await lease(directory, command, undefined, 10_000)
    order.push(command)
    await Bun.sleep(20)
    done()
  })
  await Bun.sleep(105)
  release()
  await Promise.all(waiters)
  expect(order).toEqual(['smoke', 'affected', 'hitches'])
  expect(existsSync(directory)).toBe(false)
})

it('a waiter with no time limit waits its turn', async () => {
  const f = setup()
  const directory = join(f.ws.state, 'locks/workspace')
  const release = await lease(directory, 'verify')
  const waiting = lease(directory, 'scenario run', undefined, Number.POSITIVE_INFINITY)
  await Bun.sleep(200)
  release()
  ;(await waiting)()
  expect(existsSync(directory)).toBe(false)
})

it('a lease taken back goes ahead of the line, waiting only for the holder, and says what idles meanwhile', async () => {
  const f = setup()
  const directory = join(f.ws.state, 'locks/workspace')
  const said = vi.spyOn(console, 'error').mockImplementation(() => {})
  // Every ticket joins in the same millisecond, so only the take-back's place orders them.
  const now = vi.spyOn(Date, 'now').mockReturnValue(Date.now())
  try {
    // Taken with no wait, as outside a job: its take-back still waits out the holder.
    const drawn = await claim(directory, 'scenario run')
    drawn.setDown()
    const format = await lease(directory, 'format')
    const order: string[] = []
    const queued = (async () => {
      const done = await lease(directory, 'verify', undefined, 10_000)
      order.push('verify')
      done()
    })()
    await Bun.sleep(100)
    const back = (async () => {
      await drawn.takeBack({ meanwhile: 'the GPU it holds sits idle meanwhile' })
      order.push('scenario run')
      drawn.release()
    })()
    await Bun.sleep(100)
    format()
    await Promise.all([queued, back])
    expect(order).toEqual(['scenario run', 'verify'])
    expect(said.mock.calls.flat().join('\n')).toMatch(
      /scenario run: waiting its turn for the checkout lease, which format .*; the GPU it holds sits idle meanwhile/u,
    )
  } finally {
    now.mockRestore()
    said.mockRestore()
  }
})
