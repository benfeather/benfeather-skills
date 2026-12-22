// How a start that never gets ready fails: by what stopped it, or at its deadline by the phase it was
// stuck in, with what it started closed.
import { join } from 'node:path'

import { alive, processIdentity, readJson } from '@benfeather-skills/engine-runtime'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { checkout } from '../src/checkout.ts'
import { disown, own, ownedOn } from '../src/gui-owned.ts'
import { launchGui } from '../src/gui.ts'
import { freePort, guiSession as gui, ownedRecord } from './fake.ts'
import {
  hanging,
  holdDeadlines,
  passS,
  reported,
  settled,
  startAt,
  unhurriedS,
} from './gui-deadline.ts'
import { holdPool, slotsHeld as pool } from './held.ts'

afterEach(() => {
  vi.useRealTimers()
})

describe('GUI Blender that never gets ready', () => {
  it.each([
    ['missing', 'ADDON_MISSING', /no add-on/u],
    ['exit', 'GUI_EXITED', /Unable to open a display/u],
    ['broken', 'ADDON_NOT_LISTENING', /^$/u],
  ])('fails %s as %s, closing what it started', async (mode, code, message) => {
    const s = gui(mode)
    const ws = checkout(s.cwd)
    const port = await freePort()
    await expect(launchGui(s, ws, { port, timeoutS: unhurriedS })).rejects.toMatchObject({
      code,
      message: expect.stringMatching(message) as unknown,
    })
    expect(ownedOn(s.env, port)).toBeNull()
    expect(pool(ws).held).toBe(0)
  })

  it.each([
    ['hang', hanging, 'GUI_TIMEOUT', /hadn't opened its window.*so it was closed/u],
    ['deaf', reported, 'ADDON_NOT_CONNECTING', /said it listens.*so it was closed/u],
  ])('fails %s at its deadline, closing what it started', async (mode, phase, code, message) => {
    holdDeadlines()
    const s = gui(mode)
    const ws = checkout(s.cwd)
    const port = await freePort()
    const launched = settled(launchGui(s, ws, { port, timeoutS: 1 }))
    await startAt(s, port, phase)
    passS(2)
    expect(await launched).toMatchObject({
      code,
      message: expect.stringMatching(message) as unknown,
    })
    expect(ownedOn(s.env, port)).toBeNull()
    expect(pool(ws).held).toBe(0)
  })
})

describe('GUI Blender that fails after it starts', () => {
  it('a Blender whose startup failed has ended once the call reports it', async () => {
    const s = gui('missing')
    const ws = checkout(s.cwd)
    const port = await freePort()
    await expect(launchGui(s, ws, { port, timeoutS: unhurriedS })).rejects.toMatchObject({
      code: 'ADDON_MISSING',
    })
    const dir = join(ws.state, 'gui')
    const [status] = [...new Bun.Glob('*.status.json').scanSync(dir)]
    const { pid } = readJson<{ pid: number }>(join(dir, String(status)))
    expect(alive(pid)).toBe(false)
  })

  it('fails GUI_TIMEOUT while it waits for a slot, giving the wait up', async () => {
    // The pool's size is pinned: Bun counts cores by a CPU quota, so in a quota scope this test
    // would hold fewer slots than the supervisor, in a scope of its own, counts (#398).
    vi.stubEnv('ENGINE_RUNTIME_SLOTS', '2')
    const s = gui('listen')
    const ws = checkout(s.cwd)
    const port = await freePort()
    const holder = await holdPool(ws, 'hold')
    try {
      await expect(launchGui(s, ws, { port, timeoutS: 1 })).rejects.toMatchObject({
        code: 'GUI_TIMEOUT',
        message: expect.stringMatching(/waited 1 s for a slot/u) as unknown,
      })
    } finally {
      await holder.release()
      vi.unstubAllEnvs()
    }
    expect(ownedOn(s.env, port)).toBeNull()
  })

  it('fails ADDON_NOT_CONNECTING when the Blender it started stops answering', async () => {
    const s = gui('listen')
    const port = await freePort()
    const record = ownedRecord(port, process.pid, {
      pid: process.pid,
      identity: processIdentity(process.pid),
    })
    own(s.env, record)
    try {
      await expect(
        launchGui(s, checkout(s.cwd), { port, timeoutS: unhurriedS }),
      ).rejects.toMatchObject({
        code: 'ADDON_NOT_CONNECTING',
        message: expect.stringMatching(/no longer answers there/u) as unknown,
      })
    } finally {
      await disown(s.env, record)
    }
  })
})
