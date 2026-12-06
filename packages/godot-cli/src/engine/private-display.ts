import { spawn, type ChildProcess } from 'node:child_process'
import { basename } from 'node:path'

import { ToolError, gpuDriverProblem, stopGroup } from 'dev-runtime'

import { vulkanDriver, type Environment, type Render } from './visuals.ts'

/** The display number Xvfb prints once it is ready; fails if it exits, or can't start, first. */
function displayNumber(child: ChildProcess): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new ToolError('DISPLAY_TIMEOUT', 'Xvfb did not provide a display.'))
    }, 10000)
    child.stdout?.once('data', (data: Buffer) => {
      clearTimeout(timer)
      resolve(data.toString().trim())
    })
    child.once('error', (error) => {
      clearTimeout(timer)
      reject(new ToolError('DISPLAY_UNAVAILABLE', String(error)))
    })
    child.once('exit', () => {
      clearTimeout(timer)
      reject(new ToolError('DISPLAY_UNAVAILABLE', 'Xvfb exited before becoming ready.'))
    })
  })
}

/**
 * Fails, saying where it comes from, when Xvfb, the private display a drawn run needs, isn't on
 * PATH.
 */
export function requireXvfb(env: Environment): void {
  if (Bun.which('Xvfb', { PATH: env['PATH'] ?? '' }) === null)
    throw new ToolError(
      'DISPLAY_UNAVAILABLE',
      "Xvfb is not on PATH, and a drawn run or a worktree's editor needs it. godot-dev's Nix package puts it on its PATH on Linux, as a project's dev shell may; otherwise install xorg-server (Xvfb) on the machine.",
    )
}

export async function withDisplay<T>(
  mode: Render,
  env: Environment,
  signal: AbortSignal,
  action: (env: Environment) => Promise<T>,
): Promise<T> {
  if (mode === 'headless') return action(env)
  const driver = vulkanDriver(mode, env)
  if (mode === 'gpu' && /nvidia/iu.test(basename(driver))) {
    const problem = gpuDriverProblem()
    if (problem !== undefined) throw new ToolError('RENDERER_UNAVAILABLE', problem)
  }
  requireXvfb(env)
  const child = spawn(
    'Xvfb',
    ['-displayfd', '1', '-screen', '0', '1920x1080x24', '-nolisten', 'tcp'],
    { env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] },
  )
  // An abort while Xvfb starts stops it; once the display is up, the action's own run stops its
  // process, and the display outlives it, so a copy stopped never first loses its display.
  const stop = () => {
    stopGroup(child)
  }
  signal.addEventListener('abort', stop, { once: true })
  try {
    const number = await displayNumber(child)
    signal.removeEventListener('abort', stop)
    return await action({
      ...env,
      DISPLAY: `:${number}`,
      WAYLAND_DISPLAY: undefined,
      VK_DRIVER_FILES: driver,
      VK_ICD_FILENAMES: driver,
    })
  } finally {
    stopGroup(child, 'SIGKILL')
    signal.removeEventListener('abort', stop)
  }
}
