// A `gui` call on a port where another call's start is in flight: it joins that start, or takes it
// over once the call that made it is gone.
import { alive, processIdentity } from '@benfeather-skills/engine-runtime'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { checkout } from '../src/checkout.ts'
import { own, ownedOn } from '../src/gui-owned.ts'
import { stopGui } from '../src/gui-process.ts'
import { launchGui } from '../src/gui.ts'
import { freePort, guiSession as gui } from './fake.ts'
import { holdDeadlines, passS, settled, startAt, unhurriedS } from './gui-deadline.ts'
import { slotsHeld as pool } from './held.ts'

const started: { s: ReturnType<typeof gui>; port: number }[] = []

afterEach(async () => {
  vi.useRealTimers()
  // oxlint-disable-next-line eslint/no-await-in-loop -- one at a time: each ends before the next is looked at
  for (const { s, port } of started.splice(0)) await stopGui(s, port)
})

describe('two gui calls on one port', () => {
  it('start one Blender, both ready with it, the second joining the first', async () => {
    const s = gui('listen', { FAKE_GUI_DELAY_MS: '500' })
    const ws = checkout(s.cwd)
    const port = await freePort()
    started.push({ s, port })
    const [a, b] = await Promise.all([
      launchGui(s, ws, { port, timeoutS: unhurriedS }),
      launchGui(s, ws, { port, timeoutS: unhurriedS }),
    ])
    expect(b.pid).toBe(a.pid)
    expect([a, b].filter((ready) => ready.reused)).toHaveLength(1)
    expect([a.owned, b.owned]).toEqual([true, true])
    expect(pool(ws).held).toBe(1)
    expect(ownedOn(s.env, port)?.pid).toBe(a.pid)
    await stopGui(s, port)
    expect(alive(a.pid)).toBe(false)
    expect(pool(ws).held).toBe(0)
  })

  it('leave a start that the joining call gives up on to the call that started it', async () => {
    const s = gui('hang')
    const ws = checkout(s.cwd)
    const port = await freePort()
    holdDeadlines()
    const first = settled(launchGui(s, ws, { port, timeoutS: 60 }))
    await startAt(s, port)
    const second = settled(launchGui(s, ws, { port, timeoutS: 1 }))
    passS(2)
    expect(await second).toMatchObject({
      code: 'GUI_TIMEOUT',
      message: expect.stringMatching(
        /the blender-cli gui call that started it closes it/u,
      ) as unknown,
    })
    expect(ownedOn(s.env, port)).not.toBeNull()
    passS(60)
    expect(await first).toMatchObject({ code: 'GUI_TIMEOUT' })
    expect(ownedOn(s.env, port)).toBeNull()
    expect(pool(ws).held).toBe(0)
  })

  it('records the pid of a session it started when a reuse finds it first', async () => {
    const s = gui('listen')
    const ws = checkout(s.cwd)
    const port = await freePort()
    started.push({ s, port })
    const first = await launchGui(s, ws, { port, timeoutS: unhurriedS })
    own(s.env, { ...ownedOn(s.env, port)!, pid: null, identity: null })
    expect(await launchGui(s, ws, { port, timeoutS: unhurriedS })).toMatchObject({
      reused: true,
      owned: true,
    })
    expect(ownedOn(s.env, port)?.pid).toBe(first.pid)
  })
})

describe('a start whose calling gui was killed', () => {
  it('take over a start whose calling gui was killed, closing it at their own deadline', async () => {
    const s = gui('hang')
    const ws = checkout(s.cwd)
    const port = await freePort()
    // It fails once the takeover closes its Blender, which can come before the takeover's own
    // failure is checked (#398).
    const first = settled(launchGui(s, ws, { port, timeoutS: unhurriedS }))
    const record = await startAt(s, port)
    // The call that started it is gone, as when its shell's timeout kills it.
    const gone = Bun.spawnSync(['true']).pid
    own(s.env, { ...record, caller: gone, callerIdentity: processIdentity(gone) })
    await expect(launchGui(s, ws, { port, timeoutS: 1 })).rejects.toMatchObject({
      code: 'GUI_TIMEOUT',
      message: expect.stringMatching(/so it was closed/u) as unknown,
    })
    expect(alive(record.supervisor, record.supervisorIdentity)).toBe(false)
    expect(ownedOn(s.env, port)).toBeNull()
    expect(await first).toMatchObject({ code: 'GUI_EXITED' })
    expect(pool(ws).held).toBe(0)
  })
})
