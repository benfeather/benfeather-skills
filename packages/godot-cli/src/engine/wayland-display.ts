import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { ToolError } from '@benfeather-skills/engine-runtime'

import type { Display, DisplayServer } from './display-server.ts'
import { makeRuntimeFolder, removeRuntimeFolder } from './runtime-folder.ts'
import type { Environment, Render } from './visuals.ts'
import { onPath } from '../core/on-path.ts'

/**
 * The headless sway's configuration: an output the size of Xvfb's screen with no background
 * program, every window floating, undecorated, at the size it asks for (a tiling or kiosk
 * compositor would override Godot's --resolution), and the socket's name printed on sway's stdout
 * once it listens.
 *
 * It also flips the output's subpixel layout twice a second, which sends every client a wl_output
 * event, until sway is gone. Godot 4.7's Wayland driver can hang at quit: its main thread's closing
 * roundtrip may take the reply its events thread is waiting in poll() for, and an idle headless
 * compositor sends nothing more, so the join never returns. A desktop's steady events hide this;
 * the flip stands in for them, and Godot ignores the subpixel layout.
 */
const swayConfig = [
  'output * mode 1920x1080',
  'swaybg_command -',
  'default_border none',
  'default_floating_border none',
  'floating_maximum_size -1 x -1',
  'for_window [all] floating enable',
  'exec echo "$WAYLAND_DISPLAY"',
  `exec sh -c 'while swaymsg -q output "*" subpixel rgb && sleep 0.5 && swaymsg -q output "*" subpixel none; do sleep 0.5; done'`,
  '',
].join('\n')

/** What ties a process to the user's own session: its displays, its bus and sway's sockets. */
const sessionVariables = [
  'DISPLAY',
  'WAYLAND_DISPLAY',
  'DBUS_SESSION_BUS_ADDRESS',
  'SWAYSOCK',
  'I3SOCK',
] as const

function withoutSession(env: Environment): Environment {
  return { ...env, ...Object.fromEntries(sessionVariables.map((name) => [name, undefined])) }
}

/**
 * Fails, saying where it comes from, when sway, the private Wayland display, isn't on PATH.
 * @param env - The environment it runs under.
 */
function requireSway(env: Environment): void {
  if (onPath('sway', env) === null)
    throw new ToolError(
      'DISPLAY_UNAVAILABLE',
      "sway is not on PATH, and a drawn run with display wayland needs it. godot-cli's Nix package puts it on its PATH on Linux; otherwise install sway on the machine, or draw on display x11.",
    )
}

/**
 * A private Wayland display: a headless sway in a runtime folder of its own, where no session bus
 * starts, so nothing (the document portal above all) mounts the user's files in it, removed safely
 * once sway stops. Its client reaches it by the socket's absolute path and keeps the user's own
 * runtime folder, as on Xvfb: the run's memory scope (systemd-run --user) reaches its manager
 * there, and Godot the session bus and audio server. Software draws with sway's pixman renderer,
 * touching no card; gpu with its GLES one, which gives Godot's Vulkan the dmabuf presentation a GPU
 * driver needs.
 * @param render - The render.
 * @param env - The environment it runs under.
 * @returns A private Wayland display.
 */
export function swayServer(render: Exclude<Render, 'headless'>, env: Environment): DisplayServer {
  requireSway(env)
  const runtime = makeRuntimeFolder()
  const config = join(runtime, 'sway.conf')
  writeFileSync(config, swayConfig)
  return {
    name: 'sway',
    command: ['sway', '--config', config],
    env: {
      ...withoutSession(env),
      XDG_RUNTIME_DIR: runtime,
      WLR_BACKENDS: 'headless',
      WLR_RENDERER: render === 'gpu' ? 'gles2' : 'pixman',
      WLR_LIBINPUT_NO_DEVICES: '1',
    },
    client: (socket) => ({
      DISPLAY: undefined,
      WAYLAND_DISPLAY: join(runtime, socket),
      XDG_SESSION_TYPE: 'wayland',
    }),
    close: () => {
      removeRuntimeFolder(runtime)
    },
  }
}

/**
 * The Godot arguments that open its window on `display`: Godot tries X11 first unless told.
 * @param display - The display.
 * @returns The Godot arguments that open its window on `display`.
 */
export function displayDriverArgs(display: Display | undefined): string[] {
  return display === 'wayland' ? ['--display-driver', 'wayland'] : []
}
