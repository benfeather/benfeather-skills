import { existsSync } from 'node:fs'
import { join } from 'node:path'

import { processIdentity } from '@benfeather-skills/engine-runtime'
import { describe, expect, it } from 'vitest'

import { disown, lockPort, own, ownedAll, ownedOn, type OwnedGui } from '../src/gui-owned.ts'
import { freePort } from './fake.ts'

const env = process.env

/** A record on `port` of a start whose supervisor is `pid`, Blender not yet known. */
function record(port: number, pid: number): OwnedGui {
  return {
    version: 1,
    port,
    supervisor: pid,
    supervisorIdentity: processIdentity(pid),
    pid: null,
    identity: null,
    unit: null,
    caller: pid,
    callerIdentity: processIdentity(pid),
    checkout: '/',
    file: null,
    request: '/nonexistent/request.json',
    log: '/dev/null',
    startedAt: new Date().toISOString(),
  }
}

/** The pid of a process that has exited. */
function exited(): number {
  return Bun.spawnSync(['true']).pid
}

describe('the records of GUI Blenders blender-dev started', () => {
  it('forget a start whose supervisor has exited when read', async () => {
    const port = await freePort()
    own(env, record(port, exited()))
    const path = join(String(env['XDG_CACHE_HOME']), 'blender-dev', 'gui', `port-${port}.json`)
    expect(existsSync(path)).toBe(true)
    expect(ownedAll(env)).toEqual([])
    expect(existsSync(path)).toBe(false)
  })

  it("keep a live start's record, and disown only removes its own start's", async () => {
    const port = await freePort()
    const mine = record(port, process.pid)
    own(env, mine)
    await disown(env, { ...mine, supervisor: exited() })
    expect(ownedOn(env, port)).toEqual(mine)
    await disown(env, mine)
    expect(ownedOn(env, port)).toBeNull()
  })

  it("hold a port's lock for one caller, the next failing RESOURCE_BUSY past its deadline", async () => {
    const port = await freePort()
    const unlock = await lockPort(env, port, Number.POSITIVE_INFINITY)
    await expect(lockPort(env, port, performance.now() + 100)).rejects.toMatchObject({
      code: 'RESOURCE_BUSY',
    })
    unlock()
    ;(await lockPort(env, port, performance.now() + 100))()
  })
})
