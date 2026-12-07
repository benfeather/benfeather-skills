// Admission across a process boundary: a child started through the spawner admits inside its
// parent's admission; a started holder's process holds what it registered until it exits; and the
// card's probe is killed at its bound however it treats SIGTERM.
import { readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { expect, it } from 'vitest'

import { admit, poolDirectory, runAdmitted, type Workspace } from '../src/index.ts'
import { caller, headless, pools, scratch, type CallRun } from './admission-support.ts'

const source = (file: string): string => JSON.stringify(join(import.meta.dirname, '../src', file))

/** A process that admits one headless engine as a root, waiting for nothing, and prints its wait. */
const child = `
import { admit } from ${source('admission.ts')}
import { localMachine } from ${source('local-machine.ts')}
const root = process.argv[2] ?? ''
const ws = { root, gitRoot: null, commonDir: root, mainRoot: root, isWorktree: false, state: root }
const floor = { floorGB: 0, setting: 'none', advice: '' }
const engine = { render: 'headless', memory: { claimBytes: 2 ** 30, limitBytes: 2 ** 30, setting: 'none' } }
const inside = { env: process.env, machine: localMachine(), owner: 'test', floor, waitMs: 0 }
const run = { operation: 'nested', engines: [engine], inside }
await admit(ws, run, (held) => Promise.resolve(console.log(JSON.stringify({ waitedMs: held.waitedMs }))))
`

const oneEngine = (inside: CallRun['inside']): CallRun => ({
  operation: 'agent run',
  engines: [headless()],
  inside,
})

/**
 * How many holders and waiters `ws`'s engine slot pool has.
 * @param ws - The checkout.
 * @param folder - Which records to count.
 * @returns How many records the folder holds.
 */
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
  const root = caller({ env: { ENGINE_RUNTIME_SLOTS: '1' } })
  const result = await admit(ws, oneEngine(root), (held) =>
    runAdmitted(held, [process.execPath, script, ws.root], { cwd: ws.root }),
  )
  expect(result).toMatchObject({ exitCode: 0 })
  expect(JSON.parse(result.output)).toEqual({ waitedMs: 0 })
})

it('a started holder keeps its slot after its launch returns, and later runs wait until its process exits', async () => {
  const ws = scratch()
  const root = caller({ env: { ENGINE_RUNTIME_SLOTS: '1' }, rest: { waitMs: 60_000 } })
  const game = Bun.spawn(['sleep', '30'])
  const started = { ...oneEngine(root), operation: 'editor', holder: 'started' } as const
  await admit(ws, started, () => Promise.resolve({ pid: game.pid }))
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
