import { existsSync } from 'node:fs'
import { join } from 'node:path'

import { alive, processIdentity, readJson, scopeSupport } from '@benfeather-skills/engine-runtime'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { checkout } from '../src/checkout.ts'
import { disown, own, ownedOn, type OwnedGui } from '../src/gui-owned.ts'
import { stopGui } from '../src/gui-process.ts'
import { launchGui } from '../src/gui.ts'
import { execute, probe } from '../src/mcp.ts'
import { freePort, guiSession as gui, replyOn } from './fake.ts'
import { holdPool, slotsHeld as pool } from './held.ts'

type Session = ReturnType<typeof gui>

// Xvfb is Linux's: elsewhere Blender opens on the login session's own display. A session names
// its OS, so each test runs either way on any machine, with the stand-in Xvfb.
const onLinux = (s: Session): Session => ({ ...s, platform: 'linux' })

// Blender's macOS app, which findBlender falls back to past $BLENDER and PATH.
const macBlender = existsSync('/Applications/Blender.app/Contents/MacOS/Blender')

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
    const s = onLinux(gui('listen'))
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

  it('fails PORT_BUSY when something else holds the port, naming a busy Blender', async () => {
    const s = gui('listen')
    const port = await freePort()
    servers.push(await replyOn(port, `${JSON.stringify({ status: 'error', message: 'busy' })}\0`))
    await expect(launchGui(s, checkout(s.cwd), { port, timeoutS: 5 })).rejects.toMatchObject({
      code: 'PORT_BUSY',
      message: expect.stringMatching(/an error answer: busy.*a busy Blender/u) as unknown,
    })
  })

  it.each([
    ['missing', 'ADDON_MISSING', /no add-on/u],
    ['exit', 'GUI_EXITED', /Unable to open a display/u],
    ['hang', 'GUI_TIMEOUT', /hadn't opened its window.*so it was closed/u],
    ['deaf', 'ADDON_NOT_CONNECTING', /said it listens.*so it was closed/u],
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

  it.skipIf(macBlender)('fails BLENDER_NOT_FOUND without Blender', async () => {
    const s = gui('listen')
    const port = await freePort()
    const none = { ...s, env: { ...s.env, BLENDER: join(s.cwd, 'no-blender'), PATH: '' } }
    await expect(launchGui(none, checkout(s.cwd), { port, timeoutS: 2 })).rejects.toMatchObject({
      code: 'BLENDER_NOT_FOUND',
    })
  })
})

describe("GUI Blender's display", () => {
  it("opens on its private display even where the desktop's is set", async () => {
    const s = onLinux(gui('listen', { DISPLAY: ':7', WAYLAND_DISPLAY: 'wayland-0' }))
    const port = await freePort()
    started.push({ s, port })
    await launchGui(s, checkout(s.cwd), { port, timeoutS: 20 })
    expect(await execute(port, 'x')).toMatchObject({ result: { display: ':99|' } })
  })

  it("opens on the desktop's own display off Linux, starting no Xvfb", async () => {
    const env = { DISPLAY: ':7', WAYLAND_DISPLAY: 'wayland-0', FAKE_XVFB: 'fail' }
    const s: Session = { ...gui('listen', env), platform: 'darwin' }
    const port = await freePort()
    started.push({ s, port })
    await launchGui(s, checkout(s.cwd), { port, timeoutS: 20 })
    expect(await execute(port, 'x')).toMatchObject({ result: { display: ':7|wayland-0' } })
  })

  it('fails DISPLAY_UNAVAILABLE when Xvfb names no display, closing what it started', async () => {
    const s = onLinux(gui('listen', { FAKE_XVFB: 'fail' }))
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

describe('GUI Blender that fails after it starts', () => {
  it('a Blender whose startup failed has ended once the call reports it', async () => {
    const s = gui('missing')
    const ws = checkout(s.cwd)
    const port = await freePort()
    await expect(launchGui(s, ws, { port, timeoutS: 5 })).rejects.toMatchObject({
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
    vi.stubEnv('GODOT_DEV_SLOTS', '2')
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
    const record = ownedRecord(port, process.pid)
    own(s.env, record)
    try {
      await expect(launchGui(s, checkout(s.cwd), { port, timeoutS: 2 })).rejects.toMatchObject({
        code: 'ADDON_NOT_CONNECTING',
        message: expect.stringMatching(/no longer answers there/u) as unknown,
      })
    } finally {
      await disown(s.env, record)
    }
  })
})

/**
 * What a call left running while the test goes on settles to: its value, or the error it rejects
 * with, handled from the start so a rejection that comes before the test looks at it is never
 * unhandled, which fails the run.
 */
async function settled(call: Promise<unknown>): Promise<unknown> {
  try {
    return await call
  } catch (error) {
    return error
  }
}

/** A record of a start on `port` whose supervisor and Blender are `pid`. */
function ownedRecord(port: number, pid: number, unit: string | null = null): OwnedGui {
  const identity = processIdentity(pid)
  return {
    version: 1,
    port,
    supervisor: pid,
    supervisorIdentity: identity,
    pid: unit === null ? pid : null,
    identity: unit === null ? identity : null,
    unit,
    caller: process.pid,
    callerIdentity: processIdentity(process.pid),
    checkout: '/',
    file: null,
    request: '/nonexistent/request.json',
    log: '/dev/null',
    startedAt: new Date().toISOString(),
  }
}

describe('two gui calls on one port', () => {
  it('start one Blender, both ready with it, the second joining the first', async () => {
    const s = gui('listen', { FAKE_GUI_DELAY_MS: '500' })
    const ws = checkout(s.cwd)
    const port = await freePort()
    started.push({ s, port })
    const [a, b] = await Promise.all([
      launchGui(s, ws, { port, timeoutS: 20 }),
      launchGui(s, ws, { port, timeoutS: 20 }),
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
    const first = settled(launchGui(s, ws, { port, timeoutS: 4 }))
    await Bun.sleep(300)
    await expect(launchGui(s, ws, { port, timeoutS: 1 })).rejects.toMatchObject({
      code: 'GUI_TIMEOUT',
      message: expect.stringMatching(
        /the blender-dev gui call that started it closes it/u,
      ) as unknown,
    })
    expect(ownedOn(s.env, port)).not.toBeNull()
    expect(await first).toMatchObject({ code: 'GUI_TIMEOUT' })
    expect(ownedOn(s.env, port)).toBeNull()
    expect(pool(ws).held).toBe(0)
  })

  it('records the pid of a session it started when a reuse finds it first', async () => {
    const s = gui('listen')
    const ws = checkout(s.cwd)
    const port = await freePort()
    started.push({ s, port })
    const first = await launchGui(s, ws, { port, timeoutS: 20 })
    own(s.env, { ...(ownedOn(s.env, port) as OwnedGui), pid: null, identity: null })
    expect(await launchGui(s, ws, { port, timeoutS: 5 })).toMatchObject({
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
    const first = settled(launchGui(s, ws, { port, timeoutS: 30 }))
    while (ownedOn(s.env, port) === null) await Bun.sleep(20)
    // The call that started it is gone, as when its shell's timeout kills it.
    const gone = Bun.spawnSync(['true']).pid
    const record = ownedOn(s.env, port) as OwnedGui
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

describe.skipIf(scopeSupport(process.env) !== 'systemd')('gui stop and systemd scopes', () => {
  it("stops its supervisor's scope, and what it holds, when Blender's pid is unknown", async () => {
    const s = gui('listen')
    const port = await freePort()
    const unit = `blender-dev-test-${process.pid}-${port}.scope`
    const held = Bun.spawn([
      'systemd-run',
      '--user',
      '--scope',
      '--quiet',
      `--unit=${unit}`,
      'sleep',
      '300',
    ])
    await Bun.sleep(500)
    const supervisor = Bun.spawn(['sleep', '300'])
    own(s.env, ownedRecord(port, supervisor.pid, unit))
    expect(await stopGui(s, port)).toMatchObject({ stopped: true })
    await Promise.race([held.exited, Bun.sleep(3000)])
    expect(held.signalCode).toBe('SIGTERM')
  })
})
