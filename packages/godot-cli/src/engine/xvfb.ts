import { ToolError } from '@benfeather-skills/engine-runtime'

import type { DisplayServer } from './display-server.ts'
import type { Environment } from './visuals.ts'
import { onPath } from '../core/on-path.ts'
import { anyOf, installCommands } from '../setup/install.ts'

/**
 * Fails, naming the commands that install it, when Xvfb, the private display a drawn run needs,
 * isn't on PATH.
 * @param env - The environment it runs under.
 */
export function requireXvfb(env: Environment): void {
  if (onPath('Xvfb', env) === null)
    throw new ToolError(
      'DISPLAY_UNAVAILABLE',
      `Xvfb is not on PATH, and a drawn run or a worktree's editor needs it. Install it with ${anyOf(installCommands('Xvfb', 'linux'))}, or add it to the project's dev shell. godot-cli's Nix package puts it on its PATH.`,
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
