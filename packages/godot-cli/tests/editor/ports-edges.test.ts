// A worktree editor's port sets, chosen in this process: a set something listens on is skipped,
// an unreadable reservation is dropped, and a machine with every set taken is refused.
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { join } from 'node:path'

import { processIdentity, ownEnv } from '@benfeather-skills/engine-runtime'
import { expect, it } from 'vitest'

import type { Context } from '../../src/core/operations.ts'
import { releaseEditorPorts, withEditorPorts } from '../../src/editor/ports.ts'
import { defined, useFixtures } from '../support/fixtures.ts'

const fixture = useFixtures()

/**
 * A context on a fixture checkout, and where its editors reserve their port sets.
 * @returns A context on a fixture checkout, and where its editors reserve their port sets.
 */
function checkout() {
  const f = fixture({ 'project.godot': '[application]\n' })
  const ctx: Context = { ws: f.ws, env: ownEnv(), signal: new AbortController().signal }
  const directory = join(defined(ownEnv()['ENGINE_RUNTIME_STATE_DIR']), 'editor-ports')
  mkdirSync(directory, { recursive: true })
  return { ctx, directory }
}

/**
 * Starts nothing but this process, as an editor that holds the ports it is given.
 * @returns What it gives.
 */
const me = () => ({ pid: process.pid, identity: processIdentity(process.pid) })

/**
 * The first port of the set an editor on `root` is given while it is free.
 * @param root - The checkout's root.
 * @returns The port.
 */
const seededSet = (root: string) =>
  6600 + (createHash('sha256').update(root).digest().readUInt32BE(0) % 100) * 3

it('a set whose port something listens on is passed over for the next', async () => {
  const { ctx } = checkout()
  const seeded = seededSet(ctx.ws.root)
  const server = createServer()
  await new Promise<void>((resolve) => {
    server.listen({ port: seeded, host: '127.0.0.1' }, resolve)
  })
  try {
    const { ports } = await withEditorPorts(ctx, me)
    expect(ports.debug).not.toBe(seeded)
  } finally {
    server.close()
    releaseEditorPorts(ctx.ws)
  }
})

it('an unreadable reservation holds nothing, and is dropped', async () => {
  const { ctx, directory } = checkout()
  // Any set but the editor's own, which it reserves anew once the spoiled file is gone.
  const spoiled = join(directory, `${seededSet(ctx.ws.root) === 6600 ? 6603 : 6600}.json`)
  writeFileSync(spoiled, '{')
  await withEditorPorts(ctx, me)
  expect(existsSync(spoiled)).toBe(false)
  writeFileSync(spoiled, '{')
  releaseEditorPorts(ctx.ws)
  expect(existsSync(spoiled)).toBe(false)
})

it('with every set reserved by a live editor, no editor port set is free', async () => {
  const { ctx, directory } = checkout()
  const live = JSON.stringify({ ...me(), root: '/elsewhere' })
  for (let set = 0; set < 100; set++) writeFileSync(join(directory, `${6600 + set * 3}.json`), live)
  await expect(withEditorPorts(ctx, me)).rejects.toMatchObject({ code: 'EDITOR_PORTS_UNAVAILABLE' })
})
