import { join } from 'node:path'

import { poolReport, type Workspace } from 'dev-runtime'
import { afterEach, describe, expect, it } from 'vitest'

import { checkout } from '../src/checkout.ts'
import { doctor } from '../src/doctor.ts'
import { ownedOn } from '../src/gui-owned.ts'
import { launchGui, stopGui } from '../src/gui.ts'
import { blenderPool } from '../src/limits.ts'
import { execute, probe } from '../src/mcp.ts'
import { fakeBlender, freePort, replyOn, session } from './fake.ts'

type Session = ReturnType<typeof session>

/** The pool's holders and how many slots they hold, as doctor reports them. */
const pool = (ws: Workspace) =>
  poolReport(ws, blenderPool(ws)) as { held: number; holders: readonly object[] }

/** A session whose fake GUI Blender acts as `mode` says, without a memory scope. */
function gui(mode: string, extra: Readonly<Record<string, string | undefined>> = {}): Session {
  const base = session(fakeBlender())
  return {
    ...base,
    env: { ...base.env, FAKE_GUI_MODE: mode, BLENDER_DEV_GUI_MEMORY_GB: '0', ...extra },
  }
}

const servers: Awaited<ReturnType<typeof replyOn>>[] = []

/** What a person's own Blender session answers. */
const userSession = `${JSON.stringify({ status: 'ok', result: { pid: 1, file: '', objects: 3, version: '5.1.1' } })}\0`
const started: { s: Session; port: number }[] = []

afterEach(async () => {
  for (const { s, port } of started.splice(0)) await stopGui(s, port)
  for (const server of servers.splice(0)) server.close()
})

describe('GUI Blender', () => {
  it('starts once the add-on answers, reuses it with its scene, and stops only it', async () => {
    const s = gui('listen')
    const ws = checkout(s.cwd)
    const port = await freePort()
    started.push({ s, port })
    const first = await launchGui(s, ws, { port, file: 'scene.blend', timeoutS: 20 })
    expect(first).toMatchObject({ state: 'ready', reused: false, owned: true, port })
    expect(first.file).toBe(join(s.cwd, 'scene.blend'))
    expect(pool(ws).holders).toMatchObject([{ operation: 'blender-dev gui' }])
    expect(ownedOn(s.env, port)?.pid).toBe(first.pid)

    // On its private Xvfb display, never the desktop's.
    expect(await execute(port, 'bpy.data.meshes.new("x")')).toMatchObject({
      result: { display: ':99|' },
    })
    const second = await launchGui(s, ws, { port, file: 'other.blend', timeoutS: 20 })
    expect(second).toMatchObject({ reused: true, owned: true, pid: first.pid, objects: 4 })
    expect(second.note).toMatch(/other\.blend was not opened/u)

    expect(await stopGui(s, port)).toMatchObject({ stopped: true, port })
    expect((await probe(port)).kind).toBe('none')
    expect(pool(ws).held).toBe(0)
    expect(ownedOn(s.env, port)).toBeNull()
  })
})

describe('GUI Blender beside other sessions, and failing', () => {
  it("reuses a session it didn't start, and never closes it", async () => {
    const s = gui('listen')
    const port = await freePort()
    servers.push(await replyOn(port, userSession))
    expect(await launchGui(s, checkout(s.cwd), { port, timeoutS: 5 })).toMatchObject({
      reused: true,
      owned: false,
      pid: 1,
    })
    expect(await stopGui(s, port)).toMatchObject({ stopped: false })
    expect((await probe(port)).kind).toBe('session')
  })

  it('fails PORT_BUSY when something else holds the port', async () => {
    const s = gui('listen')
    const port = await freePort()
    servers.push(await replyOn(port, 'HTTP/1.1 400 Bad Request\r\n\r\n'))
    await expect(launchGui(s, checkout(s.cwd), { port, timeoutS: 5 })).rejects.toMatchObject({
      code: 'PORT_BUSY',
    })
  })

  it.each([
    ['missing', 'ADDON_MISSING', /no add-on/u],
    ['exit', 'GUI_EXITED', /Unable to open a display/u],
    ['hang', 'GUI_TIMEOUT', /hadn't opened its window/u],
  ])('fails %s as %s, closing what it started', async (mode, code, message) => {
    const s = gui(mode)
    const ws = checkout(s.cwd)
    const port = await freePort()
    await expect(launchGui(s, ws, { port, timeoutS: 2 })).rejects.toMatchObject({
      code,
      message: expect.stringMatching(message) as unknown,
    })
    expect(ownedOn(s.env, port)).toBeNull()
    expect(pool(ws).held).toBe(0)
  })

  it('fails NO_DISPLAY on the desktop without one, and BLENDER_NOT_FOUND without Blender', async () => {
    const s = gui('listen', { DISPLAY: undefined, WAYLAND_DISPLAY: undefined })
    const port = await freePort()
    const options = { port, desktop: true, timeoutS: 2 }
    await expect(launchGui(s, checkout(s.cwd), options)).rejects.toMatchObject({
      code: 'NO_DISPLAY',
    })
    const none = { ...s, env: { ...s.env, BLENDER: join(s.cwd, 'no-blender'), PATH: '' } }
    await expect(launchGui(none, checkout(s.cwd), { port, timeoutS: 2 })).rejects.toMatchObject({
      code: 'BLENDER_NOT_FOUND',
    })
  })
})

describe("GUI Blender's display", () => {
  it('opens on the desktop with --desktop, and on a private display without one', async () => {
    const s = gui('listen', { DISPLAY: ':7', WAYLAND_DISPLAY: undefined })
    const ws = checkout(s.cwd)
    const [desktop, own] = [await freePort(), await freePort()]
    started.push({ s, port: desktop }, { s, port: own })
    await launchGui(s, ws, { port: desktop, desktop: true, timeoutS: 20 })
    expect(await execute(desktop, 'x')).toMatchObject({ result: { display: ':7|unset' } })
    const bare = { ...s, env: { ...s.env, DISPLAY: undefined } }
    await launchGui(bare, ws, { port: own, timeoutS: 20 })
    expect(await execute(own, 'x')).toMatchObject({ result: { display: ':99|' } })
  })

  it('fails DISPLAY_UNAVAILABLE when Xvfb names no display, closing what it started', async () => {
    const s = gui('listen', { FAKE_XVFB: 'fail' })
    const ws = checkout(s.cwd)
    const port = await freePort()
    await expect(launchGui(s, ws, { port, timeoutS: 20 })).rejects.toMatchObject({
      code: 'DISPLAY_UNAVAILABLE',
      message: expect.stringMatching(/Xvfb named no display/u) as unknown,
    })
    expect(ownedOn(s.env, port)).toBeNull()
    expect(pool(ws).held).toBe(0)
  })
})

describe('doctor and GUI Blender', () => {
  it('doctor says whether a session answers on the port', async () => {
    const s = gui('listen')
    const ws = checkout(s.cwd)
    const port = await freePort()
    expect(((await doctor(s, ws, port)) as { gui: object }).gui).toMatchObject({
      reachable: false,
    })
    started.push({ s, port })
    await launchGui(s, ws, { port, timeoutS: 20 })
    expect(((await doctor(s, ws, port)) as { gui: object }).gui).toMatchObject({
      reachable: true,
      owned: true,
      started: [{ port }],
    })
  })
})
