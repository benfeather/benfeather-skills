import { existsSync, mkdtempSync, rmSync, utimesSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, expect, it } from 'vitest'

import { enterRecovery } from '../src/recovery-guard.ts'

const made: string[] = []
afterEach(() => {
  for (const path of made.splice(0)) rmSync(path, { recursive: true, force: true })
})

function guardPath(): string {
  const root = mkdtempSync(join(tmpdir(), 'recovery-guard-'))
  made.push(root)
  return join(root, 'lease.recovering')
}

it('only one recovery holds the guard at a time', () => {
  const guard = guardPath()
  const leave = enterRecovery(guard)
  expect(leave).toBeDefined()
  expect(enterRecovery(guard)).toBeUndefined()
  leave?.()
  expect(enterRecovery(guard)).toBeDefined()
})

it('a recovery that stalled past its guard leaves the guard another recovery took since', () => {
  const guard = guardPath()
  const stalled = enterRecovery(guard)
  const long = new Date(Date.now() - 10_000)
  utimesSync(guard, long, long)
  // The next waiter clears the abandoned guard, and a third takes it afresh.
  expect(enterRecovery(guard)).toBeUndefined()
  const fresh = enterRecovery(guard)
  expect(fresh).toBeDefined()
  stalled?.()
  expect(existsSync(guard)).toBe(true)
  fresh?.()
  expect(existsSync(guard)).toBe(false)
})
