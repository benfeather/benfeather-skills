import { ToolError } from '@benfeather-skills/engine-runtime'

import type { DisplayServer } from './display-server.ts'
import type { Environment } from './visuals.ts'
import { machineDisplays } from './x-display.ts'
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
 * The Xvfb that serves a claimed display (machineDisplays), printing its number once it listens.
 * @param number - The display's number.
 * @returns Its command line.
 */
const xvfbCommand = (number: number): readonly [string, ...string[]] => [
  'Xvfb',
  `:${number}`,
  '-displayfd',
  '1',
  '-screen',
  '0',
  '1920x1080x24',
  '-nolisten',
  'tcp',
]

/**
 * Starts an Xvfb that outlives this process, on a number of its own, until releaseXvfb.
 * @param start - Starts its command, and gives the process it lives as long as.
 * @returns What `start` gives.
 */
export function startXvfb<T extends Readonly<{ pid: number }>>(
  start: (command: readonly string[]) => T,
): T {
  const number = machineDisplays.claim()
  const started = start(xvfbCommand(number))
  machineDisplays.hold(number, started.pid)
  return started
}

/**
 * Gives back the number of a stopped Xvfb that startXvfb started, unless another has it since.
 * @param stopped - Its process and command, as startXvfb's `start` had them.
 */
export function releaseXvfb(stopped: Readonly<{ pid: number; command: readonly string[] }>): void {
  const number = Number(stopped.command[1]?.slice(1))
  if (machineDisplays.holds(number, stopped.pid)) machineDisplays.release(number)
}

/**
 * A private X11 display: an Xvfb on a number of its own, given back once it has stopped.
 * @param env - The environment it runs under.
 * @returns A private X11 display.
 */
export function xvfbServer(env: Environment): DisplayServer {
  requireXvfb(env)
  const number = machineDisplays.claim()
  return {
    name: 'Xvfb',
    command: xvfbCommand(number),
    env,
    started: (pid) => {
      machineDisplays.hold(number, pid)
    },
    client: (ready) => ({ DISPLAY: `:${ready}`, WAYLAND_DISPLAY: undefined }),
    close: () => {
      machineDisplays.release(number)
    },
  }
}
