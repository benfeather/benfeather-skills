import { ToolError } from '@benfeather-skills/engine-runtime'

import type { DisplayServer } from './display-server.ts'
import type { Environment } from './visuals.ts'
import { onPath } from '../core/on-path.ts'

/**
 * Fails, saying where it comes from, when Xvfb, the private display a drawn run needs, isn't on
 * PATH.
 * @param env - The environment it runs under.
 */
export function requireXvfb(env: Environment): void {
  if (onPath('Xvfb', env) === null)
    throw new ToolError(
      'DISPLAY_UNAVAILABLE',
      "Xvfb is not on PATH, and a drawn run or a worktree's editor needs it. godot-cli's Nix package puts it on its PATH on Linux, as a project's dev shell may; otherwise install xorg-server (Xvfb) on the machine.",
    )
}

/**
 * A private X11 display: an Xvfb that prints its display number once it listens.
 * @param env - The environment it runs under.
 * @returns A private X11 display.
 */
export function xvfbServer(env: Environment): DisplayServer {
  requireXvfb(env)
  return {
    name: 'Xvfb',
    command: ['Xvfb', '-displayfd', '1', '-screen', '0', '1920x1080x24', '-nolisten', 'tcp'],
    env,
    client: (number) => ({ DISPLAY: `:${number}`, WAYLAND_DISPLAY: undefined }),
  }
}
