import { spawn } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import { join } from 'node:path'

import {
  atomicJson,
  git,
  processIdentity,
  poolDirectory,
  poolReport,
  poolSize,
  poolStatus,
  stamped,
  ownEnv,
} from '@benfeather-skills/engine-runtime'
import { afterEach, beforeEach, expect, it } from 'vitest'

import { workspace } from '../../src/core/context.ts'
import { godotPool } from '../../src/core/engine-limits.ts'
import { holdSlots } from '../support/admissions.ts'
import { defined, fixture, withProcfs } from '../support/fixtures.ts'

let project: ReturnType<typeof fixture>
beforeEach(() => {
  project = fixture()
  ownEnv()['ENGINE_RUNTIME_SLOTS'] = '3'
})
afterEach(() => {
  delete ownEnv()['ENGINE_RUNTIME_SLOTS']
  project.close()
})

/**
 * Resolves once `ready` holds, polling, or fails after five seconds, which a busy machine may need.
 * @param ready - Whether it is ready.
 */
async function until(ready: () => boolean): Promise<void> {
  // oxlint-disable-next-line eslint/no-await-in-loop -- a poll: each look follows the last
  for (let i = 0; i < 500 && !ready(); i++) await Bun.sleep(10)
  expect(ready()).toBe(true)
}

withProcfs('a dead holder is shown stale, then reaped by the next launch', async () => {
  const sleeper = spawn('sleep', ['30'])
  const pid = defined(sleeper.pid)
  await until(() => processIdentity(pid) !== String(pid))
  const holders = join(poolDirectory(project.ws), 'holders')
  atomicJson(
    join(holders, 'dead.json'),
    stamped({
      token: 'dead',
      pid,
      identity: processIdentity(pid),
      slots: 3,
      covers: 3,
      operation: 'verify',
      checkout: project.ws.root,
      job: null,
      since: new Date().toISOString(),
    }),
  )
  expect(poolStatus(godotPool(project.ws)).free).toBe(0)
  sleeper.kill('SIGKILL')
  await new Promise((resolve) => {
    sleeper.once('exit', resolve)
  })
  expect(poolStatus(godotPool(project.ws)).holders[0]?.stale).toBe(true)
  const grant = await holdSlots(project.ws, 3)
  expect(grant.held.waitedMs).toBe(0)
  expect(readdirSync(holders)).not.toContain('dead.json')
  await grant.release()
})

it('the main checkout and its worktrees share one pool', async () => {
  const path = join(project.ws.root, '.tmp/linked')
  git(project.ws.root, ['worktree', 'add', '--quiet', '-b', 'linked', path])
  const linked = workspace(path)
  expect(linked.isWorktree).toBe(true)
  expect(poolDirectory(linked)).toBe(poolDirectory(project.ws))
  const main = await holdSlots(project.ws, 3, 'verify')
  let granted = false
  const other = (async () => {
    const grant = await holdSlots(linked, 1)
    granted = true
    return grant
  })()
  await until(() => poolStatus(godotPool(linked)).waiting.length === 1)
  expect(granted).toBe(false)
  const report = poolReport(linked, godotPool(linked))
  expect(report.holders.map((h) => h['checkout'])).toEqual(['.'])
  await main.release()
  const grant = await other
  expect(poolStatus(godotPool(project.ws)).holders.map((h) => h.checkout)).toEqual([linked.root])
  await grant.release()
  expect(existsSync(join(poolDirectory(linked), 'holders'))).toBe(true)
})

it('the pool defaults to half the cores, at least 2', () => {
  delete ownEnv()['ENGINE_RUNTIME_SLOTS']
  expect(poolSize().size).toBe(Math.max(2, Math.floor(availableParallelism() / 2)))
  ownEnv()['ENGINE_RUNTIME_SLOTS'] = '5'
  expect(poolSize()).toEqual({ size: 5, source: 'ENGINE_RUNTIME_SLOTS' })
})
