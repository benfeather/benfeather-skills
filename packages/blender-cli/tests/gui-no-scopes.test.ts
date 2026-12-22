import { chmodSync, existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import type * as Runtime from '@benfeather-skills/engine-runtime'
import { expect, it, vi } from 'vitest'

import { checkout } from '../src/checkout.ts'
import { ownedOn } from '../src/gui-owned.ts'
import { stopGui, stopOwned } from '../src/gui-process.ts'
import { launchGui } from '../src/gui.ts'
import { freePort, guiSession, ownedRecord, scratch } from './fake.ts'
import { unhurriedS } from './gui-deadline.ts'

// Whether systemd gives scopes is the machine's: here it gives none, whatever this machine has.
vi.mock('@benfeather-skills/engine-runtime', async (original) => ({
  ...(await original<typeof Runtime>()),
  scopeSupport: () => 'watchdog only',
}))

/**
 * A GUI session with a stand-in systemctl first on PATH, and the file it logs any stop to.
 * @returns The session and the stop log's path.
 */
function scopelessSession(): { s: ReturnType<typeof guiSession>; stops: string } {
  const bin = scratch()
  const stops = join(bin, 'stops.log')
  writeFileSync(join(bin, 'systemctl'), `#!/bin/sh\necho "$@" >> '${stops}'\n`)
  chmodSync(join(bin, 'systemctl'), 0o755)
  const base = guiSession('listen')
  return { s: { ...base, env: { ...base.env, PATH: `${bin}:${base.env['PATH'] ?? ''}` } }, stops }
}

it('starts its supervisor in no scope where systemd gives none, and stops it by signal alone', async () => {
  const { s, stops } = scopelessSession()
  const port = await freePort()
  await launchGui(s, checkout(s.cwd), { port, timeoutS: unhurriedS })
  expect(ownedOn(s.env, port)?.unit).toBeNull()
  await stopGui(s, port)
  expect(existsSync(stops)).toBe(false)
})

it('asks systemd to stop no scope a record names where systemd gives none', async () => {
  const { s, stops } = scopelessSession()
  const gone = Bun.spawnSync(['true']).pid
  await stopOwned(s.env, ownedRecord(await freePort(), gone, { unit: 'blender-cli-gui-x.scope' }))
  expect(existsSync(stops)).toBe(false)
})
