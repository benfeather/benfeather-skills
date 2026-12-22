import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { checkout } from '../src/checkout.ts'
import { ownedOn } from '../src/gui-owned.ts'
import { stopGui } from '../src/gui-process.ts'
import { launchGui } from '../src/gui.ts'
import { execute, probe } from '../src/mcp.ts'
import { freePort, guiSession as gui, replyOn, userSession } from './fake.ts'
import { unhurriedS } from './gui-deadline.ts'
import { slotsHeld as pool } from './held.ts'

type Session = ReturnType<typeof gui>

// Xvfb is Linux's: elsewhere Blender opens on the login session's own display. A session names
// its OS, so each test runs either way on any machine, with the stand-in Xvfb.
const onLinux = (s: Session): Session => ({ ...s, platform: 'linux' })

const servers: Awaited<ReturnType<typeof replyOn>>[] = []

const started: { s: Session; port: number }[] = []

afterEach(async () => {
  // oxlint-disable-next-line eslint/no-await-in-loop -- one at a time: each ends before the next is looked at
  for (const { s, port } of started.splice(0)) await stopGui(s, port)
  for (const server of servers.splice(0)) server.close()
})

describe('GUI Blender', () => {
  it('starts once the add-on answers, reuses it with its scene, and stops only it', async () => {
    const s = onLinux(gui('listen'))
    const ws = checkout(s.cwd)
    const port = await freePort()
    started.push({ s, port })
    const first = await launchGui(s, ws, { port, file: 'scene.blend', timeoutS: unhurriedS })
    expect(first).toMatchObject({ state: 'ready', reused: false, owned: true, port })
    expect(first.file).toBe(join(s.cwd, 'scene.blend'))
    expect(pool(ws).holders).toMatchObject([{ operation: 'blender-cli gui' }])
    expect(ownedOn(s.env, port)?.pid).toBe(first.pid)

    // On its private Xvfb display, never the desktop's.
    expect(await execute(port, 'bpy.data.meshes.new("x")')).toMatchObject({
      result: { display: ':99|' },
    })
    const second = await launchGui(s, ws, { port, file: 'other.blend', timeoutS: unhurriedS })
    expect(second).toMatchObject({ reused: true, owned: true, pid: first.pid, objects: 4 })
    expect(second.note).toMatch(/other\.blend was not opened/u)

    expect(await stopGui(s, port)).toMatchObject({ stopped: true, port })
    expect((await probe(port)).kind).toBe('none')
    expect(pool(ws).held).toBe(0)
    expect(ownedOn(s.env, port)).toBeNull()
  })
})

describe('GUI Blender beside other sessions', () => {
  it("reuses a session it didn't start, and never closes it", async () => {
    const s = gui('listen')
    const port = await freePort()
    servers.push(await replyOn(port, userSession))
    expect(await launchGui(s, checkout(s.cwd), { port, timeoutS: unhurriedS })).toMatchObject({
      reused: true,
      owned: false,
      pid: 1,
    })
    expect(await stopGui(s, port)).toMatchObject({ stopped: false })
    expect((await probe(port)).kind).toBe('session')
  })

  it('fails PORT_BUSY when something else holds the port, naming a busy Blender', async () => {
    const s = gui('listen')
    const port = await freePort()
    servers.push(await replyOn(port, `${JSON.stringify({ status: 'error', message: 'busy' })}\0`))
    await expect(
      launchGui(s, checkout(s.cwd), { port, timeoutS: unhurriedS }),
    ).rejects.toMatchObject({
      code: 'PORT_BUSY',
      message: expect.stringMatching(/an error answer: busy.*a busy Blender/u) as unknown,
    })
  })
})

describe("GUI Blender's display", () => {
  it("opens on its private display even where the desktop's is set", async () => {
    const s = onLinux(gui('listen', { DISPLAY: ':7', WAYLAND_DISPLAY: 'wayland-0' }))
    const port = await freePort()
    started.push({ s, port })
    await launchGui(s, checkout(s.cwd), { port, timeoutS: unhurriedS })
    expect(await execute(port, 'x')).toMatchObject({ result: { display: ':99|' } })
  })

  it("opens on the desktop's own display off Linux, starting no Xvfb", async () => {
    const env = { DISPLAY: ':7', WAYLAND_DISPLAY: 'wayland-0', FAKE_XVFB: 'fail' }
    const s: Session = { ...gui('listen', env), platform: 'darwin' }
    const port = await freePort()
    started.push({ s, port })
    await launchGui(s, checkout(s.cwd), { port, timeoutS: unhurriedS })
    expect(await execute(port, 'x')).toMatchObject({ result: { display: ':7|wayland-0' } })
  })

  it('fails DISPLAY_UNAVAILABLE when Xvfb names no display, closing what it started', async () => {
    const s = onLinux(gui('listen', { FAKE_XVFB: 'fail' }))
    const ws = checkout(s.cwd)
    const port = await freePort()
    await expect(launchGui(s, ws, { port, timeoutS: unhurriedS })).rejects.toMatchObject({
      code: 'DISPLAY_UNAVAILABLE',
      message: expect.stringMatching(/Xvfb named no display/u) as unknown,
    })
    expect(ownedOn(s.env, port)).toBeNull()
    expect(pool(ws).held).toBe(0)
  })
})
