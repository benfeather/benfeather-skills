// play watches one copy start: a window that comes up, or stays up, is running; one that can't is
// stopped and fails play.
import { alive } from 'dev-runtime'
import { afterEach, expect, it } from 'vitest'

import type { Context } from '../../src/core/operations.ts'
import { startProcess, stopProcess } from '../../src/editor/processes.ts'
import { playStarted } from '../../src/engine/play-start.ts'
import { fixture } from '../support/fixtures.ts'

const renderer = "echo 'Vulkan 1.4.0 - Forward+ - Using Device #0: Fake - Card'"
const waylandFailed = 'echo "ERROR: Can\'t connect to a Wayland display."'
const allFailed = "echo 'ERROR: Unable to create DisplayServer, all display drivers failed.'"

const cleanup: (() => Promise<unknown> | void)[] = []
afterEach(async () => {
  for (const close of cleanup.splice(0).toReversed()) await close()
})

/** A copy started as a shell running `lines`, in a fresh checkout. */
function copy(lines: readonly string[]) {
  const f = fixture({ 'project.godot': '[application]\n' })
  cleanup.push(f.close)
  const ctx: Context = { ws: f.ws, signal: new AbortController().signal, env: process.env }
  const started = startProcess(ctx, 'play', ['sh', '-c', lines.join('\n')])
  cleanup.push(() => stopProcess(ctx, 'play'))
  return { ctx, started }
}

it('takes a copy as running when a driver fails but the next one opens the window', async () => {
  const { ctx, started } = copy([waylandFailed, renderer, 'exec sleep 30'])
  await expect(playStarted(ctx, started, ctx.env)).resolves.toBeUndefined()
  expect(alive(started.pid, started.identity)).toBe(true)
})

it('takes a copy still alive when the wait runs out as running', async () => {
  const { ctx, started } = copy(['exec sleep 30'])
  await expect(playStarted(ctx, started, ctx.env, 300)).resolves.toBeUndefined()
  expect(alive(started.pid, started.identity)).toBe(true)
})

it('stops a copy whose display drivers all failed, and fails DISPLAY_UNAVAILABLE', async () => {
  const { ctx, started } = copy([waylandFailed, allFailed, 'exec sleep 30'])
  const failed = await playStarted(ctx, started, { WAYLAND_DISPLAY: 'wayland-9' }).then(
    () => null,
    (error: unknown) => error,
  )
  expect(failed).toMatchObject({ code: 'DISPLAY_UNAVAILABLE' })
  expect(String(failed)).toMatch(/Wayland display.*WAYLAND_DISPLAY=wayland-9/u)
  expect(alive(started.pid, started.identity)).toBe(false)
})

it('fails DISPLAY_UNAVAILABLE for a copy that exits after a display driver failed', async () => {
  const { ctx, started } = copy([waylandFailed, 'exit 1'])
  await expect(playStarted(ctx, started, ctx.env)).rejects.toMatchObject({
    code: 'DISPLAY_UNAVAILABLE',
  })
})
