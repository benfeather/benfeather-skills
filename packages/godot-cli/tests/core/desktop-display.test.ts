// The desktop's display, found from its sockets when the caller's environment names none.
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, expect, it } from 'vitest'

import { desktopDisplay } from '../../src/core/desktop-display.ts'
import { scratch } from '../support/fixtures.ts'

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const close of cleanup.splice(0).toReversed()) close()
})

/** A runtime folder and an X socket folder, each holding a listening socket for every name. */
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
  return { runtime, xDir }
}

it('finds a Wayland socket other than wayland-0, skipping lock files and plain files', () => {
  const { runtime, xDir } = sockets(['wayland-1'])
  writeFileSync(join(runtime, 'wayland-1.lock'), '')
  writeFileSync(join(runtime, 'wayland-0'), '')
  expect(desktopDisplay(runtime, xDir)).toEqual({
    XDG_RUNTIME_DIR: runtime,
    WAYLAND_DISPLAY: 'wayland-1',
  })
})

it('takes the newest Wayland socket: the session that started last is the live one', () => {
  const { runtime, xDir } = sockets(['wayland-0', 'wayland-1'])
  const past = new Date(Date.now() - 3_600_000)
  utimesSync(join(runtime, 'wayland-1'), past, past)
  expect(desktopDisplay(runtime, xDir)).toMatchObject({ WAYLAND_DISPLAY: 'wayland-0' })
})

it('falls back to the lowest X socket when no Wayland socket is live', () => {
  const { runtime, xDir } = sockets([], ['X12', 'X1'])
  writeFileSync(join(xDir, 'X0'), '')
  expect(desktopDisplay(runtime, xDir)).toEqual({ DISPLAY: ':1' })
})

it('finds nothing when neither folder holds a socket, or exists', () => {
  const { runtime, xDir } = sockets([])
  expect(desktopDisplay(runtime, xDir)).toEqual({})
  expect(desktopDisplay(join(runtime, 'gone'), join(xDir, 'gone'))).toEqual({})
})
