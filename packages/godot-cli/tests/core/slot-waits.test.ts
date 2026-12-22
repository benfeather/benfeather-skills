// An engine launch queues for a slot, and its own timeout starts only once it has one.
import { chmodSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { poolStatus, ownEnv } from '@benfeather-skills/engine-runtime'
import { afterEach, beforeEach, expect } from 'vitest'

import { godotPool } from '../../src/core/engine-limits.ts'
import { engine } from '../../src/core/environment.ts'
import { holdSlots, rootContext } from '../support/admissions.ts'
import { fixture, inIsolation, until } from '../support/fixtures.ts'

let project: ReturnType<typeof fixture>
beforeEach(() => {
  project = fixture()
  ownEnv()['ENGINE_RUNTIME_SLOTS'] = '3'
})
afterEach(() => {
  delete ownEnv()['ENGINE_RUNTIME_SLOTS']
  delete ownEnv()['ENGINE_RUNTIME_SLOT_WAIT']
  project.close()
})

/**
 * Holds `slots` engine slots in the project as `operation`, inside `env`'s admission if it names
 * one.
 * @param slots - The slots.
 * @param operation - The operation.
 * @param env - The environment it runs under.
 * @returns What it gives.
 */
const take = (
  slots: number,
  operation = 'test',
  env?: Readonly<Record<string, string | undefined>>,
) => holdSlots(project.ws, slots, operation, env)

inIsolation('an engine run queues for a slot, and its timeout starts once it has one', async () => {
  const godot = join(project.ws.root, '.tmp/godot')
  project.write(
    '.tmp/godot',
    '#!/bin/sh\n[ "$1" = --version ] && echo 4.7.0 && exit 0\nsleep 0.5\n',
  )
  chmodSync(godot, 0o755)
  writeFileSync(join(project.ws.root, '.tmp/.keep'), '')
  ownEnv()['ENGINE_RUNTIME_SLOTS'] = '1'
  // Its limit: far above the engine's half second, so load can't use it up
  const queuedMs = 5000
  const holder = await take(1, 'verify')
  const run = engine(rootContext(project.ws), ['--headless'], {
    env: { ...ownEnv(), GODOT: godot },
    timeoutMs: queuedMs,
  })
  await until(() => poolStatus(godotPool(project.ws)).waiting.length === 1)
  await Bun.sleep(1.2 * queuedMs)
  await holder.release()
  const result = await run
  // It queued for longer than its limit, yet ran to its end.
  expect(result).toMatchObject({ exitCode: 0, timedOut: false })
  expect(result.slotWaitMs).toBeGreaterThan(queuedMs)
  expect(poolStatus(godotPool(project.ws)).held).toBe(0)
})
