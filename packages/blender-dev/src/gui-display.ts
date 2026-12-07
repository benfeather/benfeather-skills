// GUI Blender's private display: an Xvfb of its own, so Blender opens whatever state the desktop is
// in. A locked desktop whose monitors sleep offers a new window no output: GUI Blender then stalls
// before it makes its window (Wayland) or fails to make a 0x0 one (X11), and never runs its startup
// script. The Wayland stall is by design on both sides: with no monitors, mutter sends a new
// xdg-shell surface no first configure, and Blender waits for that configure before it draws.
// On Xvfb, Blender draws with its Vulkan backend on the GPU; Xvfb's own GL is software.

import { closeSync, openSync } from 'node:fs'

import { ToolError } from '@benfeather-skills/engine-runtime'

import { anyOf, xvfbInstall } from './install.ts'

/** How long Xvfb has to name its display, unless a caller gives its own. */
const defaultStartMs = 10_000

/**
 * Xvfb on `env`'s PATH; DISPLAY_UNAVAILABLE without it.
 * @param env - The environment whose PATH is searched.
 * @returns Xvfb's path.
 */
export function requireXvfb(env: Readonly<Record<string, string | undefined>>): string {
  const path = Bun.which('Xvfb', { PATH: env['PATH'] ?? '' })
  if (path === null)
    throw new ToolError(
      'DISPLAY_UNAVAILABLE',
      `Xvfb is not on PATH, and GUI Blender opens on a private Xvfb display. blender-dev's Nix package puts it on its PATH on Linux; otherwise install it with ${anyOf(xvfbInstall)}, or render headless with \`blender-dev run --gpu script.py\`.`,
    )
  return path
}

/** A private display that runs until `stop`, and the environment that opens a window on it. */
export interface PrivateDisplay {
  readonly env: Record<string, string | undefined>
  readonly stop: () => void
}

/**
 * The first line `stream` gives, or '' when it ends or `ms` pass first.
 * @param stream - The stream to read.
 * @param ms - How long to wait for the line.
 * @returns The line, or ''.
 */
async function firstLine(stream: ReadableStream<Uint8Array>, ms: number): Promise<string> {
  const reader = stream.getReader()
  const decoder = new TextDecoder()
  let text = ''
  const timer = setTimeout(() => void reader.cancel(), ms)
  try {
    while (!text.includes('\n')) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- a stream reads one chunk after another
      const { done, value } = await reader.read()
      if (done) break
      text += decoder.decode(value, { stream: true })
    }
  } finally {
    clearTimeout(timer)
    reader.releaseLock()
  }
  return text.replace(/\n[\s\S]*$/u, '').trim()
}

/**
 * Starts Xvfb on a free display, its errors in `log`, and returns `env` set to draw there: X11 with
 * no Wayland, so nothing reaches the desktop. Xvfb quits once its last client (Blender) leaves, and
 * on `stop`. Fails DISPLAY_UNAVAILABLE when Xvfb names no display within `startMs` (ten seconds).
 * @param env - The environment Blender would draw from.
 * @param log - Where Xvfb's errors go.
 * @param startMs - How long Xvfb has to name its display.
 * @returns The display's environment and its stop.
 */
export async function startDisplay(
  env: Readonly<Record<string, string | undefined>>,
  log: string,
  startMs = defaultStartMs,
): Promise<PrivateDisplay> {
  requireXvfb(env)
  const errors = openSync(log, 'a', 0o600)
  const xvfb = Bun.spawn(
    ['Xvfb', '-displayfd', '1', '-screen', '0', '1920x1080x24', '-nolisten', 'tcp', '-terminate'],
    { env: { ...env }, stdin: 'ignore', stdout: 'pipe', stderr: errors },
  )
  closeSync(errors)
  const stop = () => {
    xvfb.kill('SIGTERM')
  }
  const number = await firstLine(xvfb.stdout, startMs)
  if (!/^\d+$/u.test(number)) {
    stop()
    throw new ToolError(
      'DISPLAY_UNAVAILABLE',
      `Xvfb named no display within ${startMs / 1000} s; its errors are in ${log}. Render headless instead: blender-dev run --gpu script.py.`,
    )
  }
  // Empty, not unset: libwayland takes an unset WAYLAND_DISPLAY as wayland-0, the desktop's.
  return {
    env: { ...env, DISPLAY: `:${number}`, WAYLAND_DISPLAY: '', XDG_SESSION_TYPE: 'x11' },
    stop,
  }
}
