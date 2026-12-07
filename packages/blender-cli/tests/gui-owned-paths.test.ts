import { existsSync } from 'node:fs'
import type * as Os from 'node:os'
import { join } from 'node:path'

import type * as Runtime from '@benfeather-skills/engine-runtime'
import { alive, processIdentity } from '@benfeather-skills/engine-runtime'
import { expect, it, vi } from 'vitest'

import { own, ownedOn } from '../src/gui-owned.ts'
import { freePort, scratch, ownedRecord } from './fake.ts'

const home = vi.hoisted(() => ({ dir: '' }))

// The home folder and the process table are the machine's: each test stands in its own.
vi.mock('node:os', async (original) => ({
  ...(await original<typeof Os>()),
  homedir: () => home.dir,
}))
vi.mock('@benfeather-skills/engine-runtime', async (original) => {
  const actual = await original<typeof Runtime>()
  return { ...actual, alive: vi.fn<typeof actual.alive>(actual.alive) }
})

it('keeps its records under ~/.cache without XDG_CACHE_HOME', async () => {
  home.dir = scratch()
  const port = await freePort()
  own({}, ownedRecord(port, process.pid))
  expect(existsSync(join(home.dir, '.cache', 'blender-cli', 'gui', `port-${port}.json`))).toBe(true)
  expect(ownedOn({ XDG_CACHE_HOME: '' }, port)?.port).toBe(port)
})

it("keeps a start's record that another gui call wrote while a dead one's was read", async () => {
  const env = { XDG_CACHE_HOME: scratch() }
  const port = await freePort()
  const parent = process.ppid
  const newer = {
    ...ownedRecord(port, process.pid),
    supervisor: parent,
    supervisorIdentity: processIdentity(parent),
  }
  own(env, ownedRecord(port, process.pid))
  vi.mocked(alive).mockImplementationOnce(() => {
    own(env, newer)
    return false
  })
  expect(ownedOn(env, port)).toBeNull()
  expect(ownedOn(env, port)).toEqual(newer)
})
