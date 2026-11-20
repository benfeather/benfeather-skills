import { spawn } from 'node:child_process'
import { existsSync, readdirSync, writeFileSync } from 'node:fs'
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
  takeSlots,
} from 'dev-runtime'
import { afterEach, beforeEach, expect, it } from 'vitest'

import { workspace } from '../../src/core/context.ts'
import { godotPool } from '../../src/core/engine-limits.ts'
import { fixture, defined } from '../support/fixtures.ts'

let project: ReturnType<typeof fixture>
beforeEach(() => {
  project = fixture()
  process.env['GODOT_DEV_SLOTS'] = '3'
})
afterEach(() => {
  delete process.env['GODOT_DEV_SLOTS']
  project.close()
})

/** Resolves once `ready` holds, polling, or fails after five seconds, which a busy machine may need. */
async function until(ready: () => boolean): Promise<void> {
  for (let i = 0; i < 500 && !ready(); i++) await Bun.sleep(10)
  expect(ready()).toBe(true)
}

it('a dead holder is shown stale, then reaped by the next launch', async () => {
  const sleeper = spawn('sleep', ['30'])
  const pid = defined(sleeper.pid)
  await until(() => processIdentity(pid) !== String(pid))
  const holders = join(poolDirectory(project.ws), 'holders')
  atomicJson(join(holders, 'dead.json'), {
    token: 'dead',
    pid,
    identity: processIdentity(pid),
    slots: 3,
    covers: 3,
    operation: 'verify',
    checkout: project.ws.root,
    job: null,
    since: new Date().toISOString(),
  })
  expect(poolStatus(godotPool(project.ws)).free).toBe(0)
  sleeper.kill('SIGKILL')
  await new Promise((resolve) => {
    sleeper.once('exit', resolve)
  })
  expect(poolStatus(godotPool(project.ws)).holders[0]?.stale).toBe(true)
  const grant = await takeSlots(project.ws, 3, { pool: godotPool(project.ws) })
  expect(grant.waitedMs).toBe(0)
  expect(readdirSync(holders)).not.toContain('dead.json')
  grant.release()
})

it('the main checkout and its worktrees share one pool', async () => {
  const path = join(project.ws.root, '.tmp/linked')
  git(project.ws.root, ['worktree', 'add', '--quiet', '-b', 'linked', path])
  const linked = workspace(path)
  expect(linked.isWorktree).toBe(true)
  expect(poolDirectory(linked)).toBe(poolDirectory(project.ws))
  const main = await takeSlots(project.ws, 3, { pool: godotPool(project.ws), operation: 'verify' })
  let granted = false
  const other = (async () => {
    const grant = await takeSlots(linked, 1, { pool: godotPool(linked), operation: 'test' })
    granted = true
    return grant
  })()
  await until(() => poolStatus(godotPool(linked)).waiting.length === 1)
  expect(granted).toBe(false)
  const report = poolReport(linked, godotPool(linked)) as { holders: { checkout: string }[] }
  expect(report.holders.map((h) => h.checkout)).toEqual(['.'])
  main.release()
  const grant = await other
  expect(poolStatus(godotPool(project.ws)).holders.map((h) => h.checkout)).toEqual([linked.root])
  grant.release()
  expect(existsSync(join(poolDirectory(linked), 'holders'))).toBe(true)
})

it("each checkout admits by its own profile's engine.slots", async () => {
  delete process.env['GODOT_DEV_SLOTS']
  const profile = (root: string, slots: number) => {
    writeFileSync(
      join(root, 'godot-dev.json'),
      JSON.stringify({ version: 1, devShell: 'none', engine: { slots } }),
    )
  }
  const path = join(project.ws.root, '.tmp/linked')
  git(project.ws.root, ['worktree', 'add', '--quiet', '-b', 'linked', path])
  profile(project.ws.root, 1)
  profile(path, 3)
  const main = await takeSlots(project.ws, 1, { pool: godotPool(project.ws) })
  // The pool is full by the main checkout's size, not by the worktree's.
  expect(poolStatus(godotPool(project.ws))).toMatchObject({ size: 1, free: 0 })
  const linked = await takeSlots(workspace(path), 2, { pool: godotPool(workspace(path)) })
  expect(linked.waitedMs).toBe(0)
  expect(poolStatus(godotPool(workspace(path)))).toMatchObject({ size: 3, held: 3, free: 0 })
  linked.release()
  main.release()
})

it('the pool defaults to half the cores, at least 2', () => {
  delete process.env['GODOT_DEV_SLOTS']
  expect(poolSize().size).toBe(Math.max(2, Math.floor(availableParallelism() / 2)))
  process.env['GODOT_DEV_SLOTS'] = '5'
  expect(poolSize()).toEqual({ size: 5, source: 'GODOT_DEV_SLOTS' })
})
