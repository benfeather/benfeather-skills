import { existsSync, mkdirSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

import { atomicJson, isAbandoned, mutex, stamped } from '@benfeather-skills/engine-runtime'
import { afterEach, expect, it, vi } from 'vitest'

import { claim } from '../../src/core/claim.ts'
import { withTurn } from '../../src/core/engine-admission.ts'
import { Job } from '../../src/core/jobs.ts'
import { lease, leaseHolder } from '../../src/core/locks.ts'
import { rootContext } from '../support/admissions.ts'
import { fixture, testLimitMs, until } from '../support/fixtures.ts'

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
  expect(error).toHaveProperty(
    'message',
    expect.stringMatching(
      /^scenario run failed and did nothing: verify \(pid .*run scenario run again/su,
    ),
  )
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
  expect(error).toHaveProperty(
    'message',
    expect.stringContaining(`Wait for it with godot-cli job wait ${job.record.id}`),
  )
})

it("a child handed its parent's lease takes it at once, and leaves it held", async () => {
  const f = fixture()
  cleanup.push(f.close)
  const directory = join(f.ws.state, 'locks/workspace')
  const parent = await claim(directory, 'merge')
  try {
    await withTurn(rootContext(f.ws, { checkout: parent }), { operation: 'merge' }, async (now) => {
      vi.stubEnv('ENGINE_RUNTIME_ADMISSION', now.env['ENGINE_RUNTIME_ADMISSION'])
      const inner = await lease(directory, 'import')
      inner()
      expect(existsSync(directory)).toBe(true)
    })
  } finally {
    vi.unstubAllEnvs()
    parent.release()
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
        // oxlint-disable-next-line eslint/no-await-in-loop -- one at a time: each holds the lock before the next is looked at
        const unlock = await mutex(directory, 'test')
        held++
        most = Math.max(most, held)
        // oxlint-disable-next-line eslint/no-await-in-loop -- a poll: each look follows the last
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
  atomicJson(
    join(`${directory}.queue`, '000000000000001-dead.json'),
    stamped({ pid: dead, identity: '', token: 'dead', command: 'gone', startedAt: '' }),
  )
  const release = await lease(directory, 'verify', undefined, testLimitMs)
  const order: string[] = []
  const take = async (command: string) => {
    const done = await lease(directory, command, undefined, testLimitMs)
    order.push(command)
    await Bun.sleep(20)
    done()
  }
  const line = () => readdirSync(`${directory}.queue`).length
  const waiters: Promise<void>[] = []
  for (const command of ['smoke', 'affected', 'hitches']) {
    const ahead = line()
    waiters.push(take(command))
    // Each asks a while after the one ahead of it is in line, so their polls come at other times
    // and only the line keeps them in order.
    // oxlint-disable-next-line eslint/no-await-in-loop -- one at a time: each joins the line before the next asks
    await until(() => line() > ahead)
    // oxlint-disable-next-line eslint/no-await-in-loop -- one at a time: each joins the line before the next asks
    await Bun.sleep(15)
  }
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
