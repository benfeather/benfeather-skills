import { mkdtempSync, rmSync, type WriteFileOptions, type writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, expect, it, vi } from 'vitest'

import { newOwner, readOwner, recoverLock, takeLock } from '../src/index.ts'

// The file system is the seam: a waiter's recovery runs once, just before or just after the taker
// writes its owner record, as a slow or full disk lets it.
const race = vi.hoisted(() => ({
  beforeWrite: undefined as (() => void) | undefined,
  afterWrite: undefined as (() => void) | undefined,
}))
vi.mock('node:fs', async (importOriginal) => {
  const fs = await importOriginal<
    Readonly<Record<string, unknown>> & { writeFileSync: typeof writeFileSync }
  >()
  return {
    ...fs,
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
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function lockDirectory(): string {
  const root = mkdtempSync(join(tmpdir(), 'lock-dir-'))
  roots.push(root)
  return join(root, 'lock')
}

it('a take whose lock a waiter recovers while it writes its owner is not taken, and a later take is', () => {
  const lock = lockDirectory()
  const owner = newOwner('slow taker')
  race.afterWrite = () => {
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
