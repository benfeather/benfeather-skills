import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import type * as Runtime from '@benfeather-skills/engine-runtime'
import { processIdentity } from '@benfeather-skills/engine-runtime'
import { expect, it, vi } from 'vitest'

import { checkout } from '../src/checkout.ts'
import { own, ownedOn } from '../src/gui-owned.ts'
import { stopGui, stopOwned } from '../src/gui-process.ts'
import { launchGui } from '../src/gui.ts'
import { freePort, guiSession, scratch, ownedRecord } from './fake.ts'
import { unhurriedS } from './gui-deadline.ts'

// Whether systemd gives scopes is the machine's: here it does, through a stand-in systemd-run that
// runs its command and a stand-in systemctl that logs what it was asked to stop.
vi.mock('@benfeather-skills/engine-runtime', async (original) => ({
  ...(await original<typeof Runtime>()),
  scopeSupport: () => 'systemd',
}))

/**
 * A GUI session on Linux with the stand-in systemd first on PATH, and the file systemctl logs to.
 * @returns The session and the stop log's path.
 */
function systemdSession(): { s: ReturnType<typeof guiSession>; stops: string } {
  const bin = scratch()
  const stops = join(bin, 'stops.log')
  const run = join(bin, 'systemd-run')
  // Only a scope with a command after -- runs: a probe for scope support fails, as on a machine
  // without a user manager.
  writeFileSync(
    run,
    '#!/bin/sh\nwhile [ $# -gt 0 ] && [ "$1" != -- ]; do shift; done\n[ $# -gt 0 ] || exit 1\nshift\nexec "$@"\n',
  )
  writeFileSync(join(bin, 'systemctl'), `#!/bin/sh\necho "$@" >> '${stops}'\n`)
  chmodSync(run, 0o755)
  chmodSync(join(bin, 'systemctl'), 0o755)
  const base = guiSession('listen')
  const s = {
    ...base,
    platform: 'linux' as const,
    env: { ...base.env, PATH: `${bin}:${base.env['PATH'] ?? ''}` },
  }
  return { s, stops }
}

/**
 * A process that ignores SIGTERM, running once it says so.
 * @returns The process.
 */
async function stubborn(): Promise<Bun.Subprocess<'ignore', 'pipe'>> {
  const child = Bun.spawn(
    [
      process.execPath,
      '-e',
      "process.on('SIGTERM', () => {}); console.log('ready'); setInterval(() => {}, 1000)",
    ],
    { stdout: 'pipe' },
  )
  await child.stdout.getReader().read()
  return child
}

/**
 * Blender's pid and identity in a record.
 * @param pid - Blender's pid.
 * @returns The record's pid and identity fields.
 */
const withPid = (pid: number) => ({ pid, identity: processIdentity(pid) })

const exited = (): number => Bun.spawnSync(['true']).pid

it('starts its supervisor in a scope of its own, and stops that scope with it', async () => {
  const { s, stops } = systemdSession()
  const port = await freePort()
  await launchGui(s, checkout(s.cwd), { port, timeoutS: unhurriedS })
  const unit = ownedOn(s.env, port)?.unit
  expect(unit).toMatch(/^blender-cli-gui-supervisor-.*\.scope$/u)
  await stopGui(s, port)
  expect(readFileSync(stops, 'utf8')).toContain(`stop --quiet ${String(unit)}`)
})

it("stops Blender's own scope, which its supervisor's marker names", async () => {
  const { s, stops } = systemdSession()
  const dir = scratch()
  const marker = join(dir, 'marker.json')
  const request = join(dir, 'request.json')
  writeFileSync(request, JSON.stringify({ marker }))
  writeFileSync(
    marker,
    JSON.stringify({ command: ['systemd-run', '--unit=blender-x', '--', 'blender'] }),
  )
  await stopOwned(s.env, ownedRecord(await freePort(), exited(), { request }))
  expect(readFileSync(stops, 'utf8')).toContain('blender-x.scope')
})

it('stops no scope where neither the supervisor nor Blender named one', async () => {
  const { s, stops } = systemdSession()
  const dir = scratch()
  const request = join(dir, 'request.json')
  writeFileSync(request, JSON.stringify({ marker: join(dir, 'marker.json') }))
  await stopOwned(s.env, ownedRecord(await freePort(), exited(), { request }))
  writeFileSync(join(dir, 'marker.json'), JSON.stringify({ command: ['blender'] }))
  await stopOwned(s.env, ownedRecord(await freePort(), exited(), { request }))
  expect(existsSync(stops)).toBe(false)
})

it('fails GUI_NOT_STARTED when systemd-run cannot be run', async () => {
  const base = guiSession('listen')
  const s = { ...base, platform: 'darwin' as const, env: { ...base.env, PATH: '/nonexistent' } }
  await expect(
    launchGui(s, checkout(s.cwd), { port: await freePort(), timeoutS: unhurriedS }),
  ).rejects.toMatchObject({ code: 'GUI_NOT_STARTED' })
})

it('stops a Blender whose supervisor is gone, and kills what ignores its stop', async () => {
  const env = guiSession('listen').env
  const blender = Bun.spawn(['sleep', '300'])
  await stopOwned(env, ownedRecord(await freePort(), exited(), withPid(blender.pid)))
  expect(await blender.exited).toBeGreaterThan(0)
  const [supervisor, held] = [await stubborn(), await stubborn()]
  await stopOwned(env, ownedRecord(await freePort(), supervisor.pid, withPid(held.pid)), 200)
  await Promise.all([supervisor.exited, held.exited])
  expect([supervisor.signalCode, held.signalCode]).toEqual(['SIGKILL', 'SIGKILL'])
})

it('names the supervisor as what it stopped where Blender never started', async () => {
  const s = guiSession('listen')
  const port = await freePort()
  const supervisor = Bun.spawn(['sleep', '300'])
  own(s.env, ownedRecord(port, supervisor.pid))
  expect(await stopGui(s, port)).toMatchObject({ stopped: true, pid: supervisor.pid })
})
