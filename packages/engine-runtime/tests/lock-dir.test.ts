import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  utimesSync,
  type renameSync,
  type WriteFileOptions,
  type writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, expect, it, vi } from 'vitest'

import { heartbeatWatches } from '../src/heartbeat-watches.ts'
import { mutex, newOwner, readOwner, recoverLock, takeLock } from '../src/index.ts'
import { staleHeartbeat } from '../src/stale-heartbeat.ts'

// The file system is the seam: a waiter's recovery runs once, just before or just after the taker
// writes its owner record, as a slow or full disk lets it.
const race = vi.hoisted(() => ({
  beforeWrite: undefined as (() => void) | undefined,
  afterWrite: undefined as (() => void) | undefined,
  afterRename: undefined as (() => void) | undefined,
}))
vi.mock('node:fs', async (importOriginal) => {
  const fs = await importOriginal<
    Readonly<Record<string, unknown>> & {
      writeFileSync: typeof writeFileSync
      renameSync: typeof renameSync
    }
  >()
  return {
    ...fs,
    renameSync: (from: string, to: string) => {
      fs.renameSync(from, to)
      const after = race.afterRename
      race.afterRename = undefined
      after?.()
    },
    writeFileSync: (path: string, data: string, options?: Readonly<WriteFileOptions>) => {
      const before = race.beforeWrite
      race.beforeWrite = undefined
      before?.()
      fs.writeFileSync(path, data, options)
      const after = race.afterWrite
      race.afterWrite = undefined
      after?.()
    },
  }
})

const roots: string[] = []
afterEach(() => {
  race.beforeWrite = undefined
  race.afterWrite = undefined
  race.afterRename = undefined
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

/** Back-dates `lock` past the 5 s a take may go without its owner. */
function abandon(lock: string): void {
  const long = new Date(Date.now() - 60_000)
  utimesSync(lock, long, long)
}

function lockDirectory(): string {
  const root = mkdtempSync(join(tmpdir(), 'lock-dir-'))
  roots.push(root)
  return join(root, 'lock')
}

it('a take whose lock a waiter recovers while it writes its owner is not taken, and a later take is', () => {
  const lock = lockDirectory()
  const owner = newOwner('slow taker')
  race.afterWrite = () => {
    // The taker stalled past the abandoned mark before linking its owner.
    abandon(lock)
    recoverLock(lock, readOwner(lock))
  }
  expect(takeLock(lock, owner)).toBe(false)
  expect(takeLock(lock, owner)).toBe(true)
  expect(readOwner(lock)?.token).toBe(owner.token)
})

it('a take whose lock is recovered and taken by another before it writes its owner leaves it to them', () => {
  const lock = lockDirectory()
  const slow = newOwner('slow taker')
  const next = newOwner('next taker')
  race.beforeWrite = () => {
    abandon(lock)
    recoverLock(lock, readOwner(lock))
    expect(takeLock(lock, next)).toBe(true)
  }
  expect(takeLock(lock, slow)).toBe(false)
  expect(readOwner(lock)?.token).toBe(next.token)
})

it("a second waiter's recovery of a stale lock leaves the first waiter's fresh take", () => {
  const lock = lockDirectory()
  const stale = { ...newOwner('dead holder'), pid: 2147483647 }
  const first = newOwner('first waiter')
  // The first waiter has recovered the stale take and taken the lock; the second judged it stale
  // just before.
  expect(takeLock(lock, first)).toBe(true)
  recoverLock(lock, stale)
  expect(readOwner(lock)?.token).toBe(first.token)
})

it("a recovery that finds another's fresh take leaves it whole, though a third waiter tries the lock meanwhile", () => {
  const lock = lockDirectory()
  const stale = { ...newOwner('dead holder'), pid: 2147483647 }
  const first = newOwner('first waiter')
  expect(takeLock(lock, first)).toBe(true)
  let thirdTook = false
  race.afterRename = () => {
    thirdTook = takeLock(lock, newOwner('third waiter'))
  }
  recoverLock(lock, stale)
  expect(thirdTook).toBe(false)
  expect(readOwner(lock)?.token).toBe(first.token)
})

it('a stale take recovered here is watched no more', () => {
  const lock = lockDirectory()
  const stale = { ...newOwner('dead holder'), pid: 2147483647, namespace: '0:1' }
  expect(takeLock(lock, stale)).toBe(true)
  const file = `${lock}/owner.json`
  const long = new Date(Date.now() - 10 * 60_000)
  utimesSync(file, long, long)
  staleHeartbeat(file)
  recoverLock(lock, stale)
  expect(existsSync(lock)).toBe(false)
  expect(heartbeatWatches.has(file)).toBe(false)
})

it('a recovery leaves the lock while another recovery holds the guard', () => {
  const lock = lockDirectory()
  const stale = { ...newOwner('dead holder'), pid: 2147483647 }
  expect(takeLock(lock, stale)).toBe(true)
  mkdirSync(`${lock}.recovering`)
  recoverLock(lock, stale)
  expect(readOwner(lock)?.token).toBe(stale.token)
})

it('a guard its recovery left behind 5 s ago is cleared, and the next look recovers', () => {
  const lock = lockDirectory()
  const stale = { ...newOwner('dead holder'), pid: 2147483647 }
  expect(takeLock(lock, stale)).toBe(true)
  const guard = `${lock}.recovering`
  mkdirSync(guard)
  const long = new Date(Date.now() - 60_000)
  utimesSync(guard, long, long)
  recoverLock(lock, stale)
  expect(existsSync(guard)).toBe(false)
  recoverLock(lock, stale)
  expect(existsSync(lock)).toBe(false)
})

it('a recovery of a lock judged ownerless leaves a fresh take still writing its owner', () => {
  const lock = lockDirectory()
  // A taker between its mkdir and its owner write.
  mkdirSync(lock)
  recoverLock(lock, readOwner(lock))
  expect(existsSync(lock)).toBe(true)
})

it('a mutex wait behind a dead holder whose recovery another waiter holds still ends at its deadline (#213)', async () => {
  const lock = lockDirectory()
  const stale = { ...newOwner('dead holder'), pid: 2147483647 }
  expect(takeLock(lock, stale)).toBe(true)
  // A recovery another waiter holds and never ends, until its guard reads abandoned 5 s on: a wait
  // that checked its deadline only before recovering would spin until then and take the lock.
  mkdirSync(`${lock}.recovering`)
  await expect(mutex(lock, 'test', undefined, performance.now() - 1)).rejects.toMatchObject({
    code: 'RESOURCE_BUSY',
  })
})
