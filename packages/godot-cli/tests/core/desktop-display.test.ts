// The desktop's display, found from its sockets when the caller's environment names none.
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { userInfo } from 'node:os'
import { join } from 'node:path'

import { afterEach, expect, it } from 'vitest'

import { desktopDisplay, desktopEnvironment } from '../../src/core/desktop-display.ts'
import { until, scratch, withProcfs } from '../support/fixtures.ts'

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const close of cleanup.splice(0).toReversed()) close()
})

/**
 * A runtime folder and an X socket folder, each holding a listening socket for every name.
 * @param wayland - The wayland.
 * @param x11 - The X11 display.
 * @returns A runtime folder and an X socket folder, each holding a listening socket for every name.
 */
function sockets(wayland: readonly string[], x11: readonly string[] = []) {
  mkdirSync(scratch, { recursive: true })
  const root = mkdtempSync(join(scratch, 'display-'))
  const runtime = join(root, 'runtime')
  const xDir = join(root, 'x11')
  mkdirSync(runtime)
  mkdirSync(xDir)
  const listen = (path: string) => {
    const server = Bun.listen({
      unix: path,
      socket: {
        data: (socket) => {
          socket.end()
        },
      },
    })
    cleanup.push(() => {
      server.stop(true)
    })
  }
  for (const name of wayland) listen(join(runtime, name))
  for (const name of x11) listen(join(xDir, name))
  cleanup.push(() => {
    rmSync(root, { recursive: true, force: true })
  })
  return { root, runtime, xDir, listen }
}

it('finds a Wayland socket other than wayland-0, skipping lock files and plain files', async () => {
  const { runtime, xDir } = sockets(['wayland-1'])
  writeFileSync(join(runtime, 'wayland-1.lock'), '')
  writeFileSync(join(runtime, 'wayland-0'), '')
  expect(await desktopDisplay(runtime, xDir)).toEqual({
    XDG_RUNTIME_DIR: runtime,
    WAYLAND_DISPLAY: 'wayland-1',
  })
})

it('takes the newest Wayland socket: the session that started last is the live one', async () => {
  const { runtime, xDir } = sockets(['wayland-0', 'wayland-1'])
  const past = new Date(Date.now() - 3_600_000)
  utimesSync(join(runtime, 'wayland-1'), past, past)
  expect(await desktopDisplay(runtime, xDir)).toMatchObject({ WAYLAND_DISPLAY: 'wayland-0' })
})

it('falls back to the lowest X socket when no Wayland socket is live', async () => {
  const { runtime, xDir } = sockets([], ['X12', 'X1'])
  writeFileSync(join(xDir, 'X0'), '')
  expect(await desktopDisplay(runtime, xDir)).toEqual({ DISPLAY: ':1' })
})

it('finds nothing when neither folder holds a socket, or exists', async () => {
  const { runtime, xDir } = sockets([])
  expect(await desktopDisplay(runtime, xDir)).toEqual({})
  expect(await desktopDisplay(join(runtime, 'gone'), join(xDir, 'gone'))).toEqual({})
})

/**
 * A socket file at `path` that nothing listens on, as a compositor killed mid-session leaves.
 * @param path - The path.
 */
async function deadSocket(path: string): Promise<void> {
  const listener = Bun.spawn([
    process.execPath,
    '-e',
    `Bun.listen({ unix: ${JSON.stringify(path)}, socket: { data() {} } }); setInterval(() => {}, 1e6)`,
  ])
  await until(() => existsSync(path), 10_000)
  listener.kill('SIGKILL')
  await listener.exited
}

it('skips a newer Wayland socket nothing listens on: a compositor that died leaves its file', async () => {
  const { runtime, xDir } = sockets(['wayland-0'])
  const past = new Date(Date.now() - 3_600_000)
  utimesSync(join(runtime, 'wayland-0'), past, past)
  await deadSocket(join(runtime, 'wayland-1'))
  expect(await desktopDisplay(runtime, xDir)).toMatchObject({ WAYLAND_DISPLAY: 'wayland-0' })
})

it('skips an X socket nothing listens on, as a killed Xvfb leaves', async () => {
  const { runtime, xDir } = sockets([], ['X4'])
  await deadSocket(join(xDir, 'X2'))
  expect(await desktopDisplay(runtime, xDir)).toEqual({ DISPLAY: ':4' })
})

withProcfs(
  "skips an X display an Xvfb holds: godot-cli's private displays are never the desktop",
  async () => {
    const { root, runtime, xDir } = sockets([], ['X1', 'X5'])
    const xvfb = join(root, 'Xvfb')
    // The shell waits on a builtin, so the process is named for the script, Xvfb, and has no child
    // to outlive it holding the test runner's stderr.
    writeFileSync(xvfb, '#!/bin/sh\nread -r _\n')
    chmodSync(xvfb, 0o755)
    const server = Bun.spawn([xvfb], { stdio: ['pipe', 'ignore', 'ignore'] })
    cleanup.push(() => {
      server.kill()
    })
    writeFileSync(join(root, '.X1-lock'), `${String(server.pid).padStart(10)}\n`)
    expect(await desktopDisplay(runtime, xDir)).toEqual({ DISPLAY: ':5' })
  },
)

it("fills in the desktop's display only for an environment that names none", async () => {
  const { runtime, xDir } = sockets(['wayland-0'])
  const named = { DISPLAY: ':9', HOME: '/home/user' }
  expect(await desktopEnvironment(named, xDir)).toEqual(named)
  expect(await desktopEnvironment({ WAYLAND_DISPLAY: 'wayland-3' }, xDir)).toEqual({
    WAYLAND_DISPLAY: 'wayland-3',
  })
  expect(await desktopEnvironment({ XDG_RUNTIME_DIR: runtime, DISPLAY: '' }, xDir)).toMatchObject({
    WAYLAND_DISPLAY: 'wayland-0',
  })
})

it("looks for the session's sockets in the user's runtime folder when the environment names none", async () => {
  const { xDir } = sockets([])
  const found = await desktopEnvironment({}, xDir)
  expect(found['XDG_RUNTIME_DIR'] ?? `/run/user/${userInfo().uid}`).toBe(
    `/run/user/${userInfo().uid}`,
  )
})
