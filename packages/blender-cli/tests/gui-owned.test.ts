import { ownEnv } from '@benfeather-skills/engine-runtime'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { disown, lockPort, own, ownedAll, ownedOn } from '../src/gui-owned.ts'
import { freePort, ownedRecord } from './fake.ts'

const env = ownEnv()

/**
 * The pid of a process that has exited.
 * @returns The pid.
 */
function exited(): number {
  return Bun.spawnSync(['true']).pid
}

describe('the records of GUI Blenders blender-cli started', () => {
  it('forget a start whose supervisor has exited when read', async () => {
    const port = await freePort()
    own(env, ownedRecord(port, exited()))
    const path = join(String(env['XDG_CACHE_HOME']), 'blender-cli', 'gui', `port-${port}.json`)
    expect(existsSync(path)).toBe(true)
    expect(ownedAll(env)).toEqual([])
    expect(existsSync(path)).toBe(false)
  })

  it("keep a live start's record, and disown only removes its own start's", async () => {
    const port = await freePort()
    const mine = ownedRecord(port, process.pid)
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
    ;(await lockPort(env, port, Number.POSITIVE_INFINITY))()
  })
})
