// Admission across a process boundary: a child started through the spawner admits inside its
// parent's admission; play's process holds what it registered until it exits (ADR 0005); and the
// card's probe is killed at its bound however it treats SIGTERM.
import { readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { expect, it } from 'vitest'

import { probeCard } from '../src/gpu-card.ts'
import { admit, poolDirectory, runAdmitted, type Workspace } from '../src/index.ts'
import { caller, headless, parked, pools, scratch, type CallRun } from './admission-support.ts'

const source = (file: string): string => JSON.stringify(join(import.meta.dirname, '../src', file))

/** A process that admits one headless engine as a root, waiting for nothing, and prints its wait. */
const child = `
import { admit } from ${source('admission.ts')}
import { localMachine } from ${source('local-machine.ts')}
const root = process.argv[2] ?? ''
const ws = { root, commonDir: root, mainRoot: root, isWorktree: false, state: root, hasGit: false }
const floor = { floorGB: 0, setting: 'none', advice: '' }
const engine = { render: 'headless', memory: { claimBytes: 2 ** 30, limitBytes: 2 ** 30, setting: 'none' } }
const inside = { env: process.env, machine: localMachine(), owner: 'test', floor, waitMs: 0 }
const run = { operation: 'nested', engines: [engine], readsImport: false, queue: 'wait', inside }
await admit(ws, run, (held) => Promise.resolve(console.log(JSON.stringify({ waitedMs: held.waitedMs }))))
`

const oneEngine = (inside: CallRun['inside']): CallRun => ({
  operation: 'agent run',
  engines: [headless()],
  readsImport: false,
  queue: 'wait',
  inside,
})

/** How many holders and waiters `ws`'s engine slot pool has. */
const pool = (ws: Workspace, folder: 'holders' | 'waiting'): number => {
  try {
    return readdirSync(join(poolDirectory(ws, pools()), folder)).length
  } catch {
    return 0
  }
}

it("a process started through the spawner admits inside its parent's admission, waiting for nothing", async () => {
  const ws = scratch()
  const script = join(ws.root, 'child.ts')
  writeFileSync(script, child)
  const root = caller({ env: { GODOT_DEV_SLOTS: '1' } })
  const result = await admit(ws, oneEngine(root), (held) =>
    runAdmitted(held, [process.execPath, script, ws.root], { cwd: ws.root }),
  )
  expect(result).toMatchObject({ exitCode: 0 })
  expect(JSON.parse(result.output)).toEqual({ waitedMs: 0 })
})

it('play registers over a full pool at once, and later runs wait until its process exits (ADR 0005)', async () => {
  const ws = scratch()
  const root = caller({ env: { GODOT_DEV_SLOTS: '1' }, rest: { waitMs: 60_000 } })
  const agent = parked()
  const agentRun = admit(ws, oneEngine(root), () => agent.wait)
  await expect.poll(() => pool(ws, 'holders')).toBe(1)
  const game = Bun.spawn(['sleep', '30'])
  const played = {
    ...oneEngine(root),
    operation: 'play',
    queue: 'never',
    holder: 'started',
  } as const
  await admit(ws, played, () => Promise.resolve({ pid: game.pid }))
  agent.free()
  await agentRun
  let admitted = false
  const later = admit(ws, oneEngine(root), () => {
    admitted = true
    return Promise.resolve()
  })
  await expect.poll(() => pool(ws, 'waiting')).toBe(1)
  expect(admitted).toBe(false)
  game.kill()
  await game.exited
  await later
  expect(admitted).toBe(true)
})

it('a card probe that traps SIGTERM is killed at its bound (#237)', async () => {
  const started = performance.now()
  const card = await probeCard(['sh', '-c', "trap '' TERM; exec sleep 3"], 50)
  expect(card.memoryBytes).toBeUndefined()
  expect(performance.now() - started).toBeLessThan(2000)
})
