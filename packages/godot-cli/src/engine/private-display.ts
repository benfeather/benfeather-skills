import { spawn, type ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import { basename } from 'node:path'

import { ToolError, gpuDriverProblem, stopGroup } from '@benfeather-skills/engine-runtime'

import type { Display, DisplayServer } from './display-server.ts'
import { vulkanDriver, type Environment, type Render } from './visuals.ts'
import { swayServer } from './wayland-display.ts'
import { xvfbServer } from './xvfb.ts'

/**
 * The line a display server prints once it is ready; fails if it exits, or can't start, first.
 * @param child - The child.
 * @param name - The name.
 * @returns The line a display server prints once it is ready.
 */
function readyLine(child: ChildProcess, name: string): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new ToolError('DISPLAY_TIMEOUT', `${name} did not provide a display.`))
    }, 10000)
    child.stdout?.once('data', (data: Buffer) => {
      clearTimeout(timer)
      resolve(data.toString().trim().replace(/\n.*/su, ''))
    })
    child.once('error', (error) => {
      clearTimeout(timer)
      reject(new ToolError('DISPLAY_UNAVAILABLE', String(error)))
    })
    child.once('exit', () => {
      clearTimeout(timer)
      reject(new ToolError('DISPLAY_UNAVAILABLE', `${name} exited before becoming ready.`))
    })
  })
}

/**
 * Kills the server's process group and waits for the server to end.
 * @param child - The child.
 */
async function stopServer(child: ChildProcess): Promise<void> {
  const ended = child.exitCode !== null || child.signalCode !== null || child.pid === undefined
  const exited = ended ? Promise.resolve() : once(child, 'exit')
  stopGroup(child, 'SIGKILL')
  await exited
}

/** Where a drawn run draws: its render, and for software or gpu, the display server it asks for. */
export type DisplayOptions = Readonly<{
  render: Render
  /** X11 unless given. */
  display?: Display | undefined
  env: Environment
  signal: AbortSignal
}>

/**
 * Fails before any server starts when the GPU's driver can't draw.
 * @param render - The render.
 * @param driver - The driver.
 */
function requireGpuDriver(render: Render, driver: string): void {
  if (render !== 'gpu' || !/nvidia/iu.test(basename(driver))) return
  const problem = gpuDriverProblem()
  if (problem !== undefined) throw new ToolError('RENDERER_UNAVAILABLE', problem)
}

/**
 * The environment of a run drawn on the Mac's own display, as macOS has no private one: Godot opens
 * a window there and draws with the GPU. DISPLAY, which Godot ignores there, names it, so render
 * run can mark it as the display it provides.
 * @param options - The display's options.
 * @returns The run's environment.
 * @throws ToolError RENDERER_UNAVAILABLE for a software render, DISPLAY_UNAVAILABLE for Wayland.
 */
function macDisplay(options: DisplayOptions): Environment {
  const { render, display, env } = options
  if (render === 'software')
    throw new ToolError(
      'RENDERER_UNAVAILABLE',
      'macOS has no software Vulkan driver: draw with render gpu.',
    )
  if (display === 'wayland')
    throw new ToolError(
      'DISPLAY_UNAVAILABLE',
      "macOS has no Wayland: leave display unset to draw on the Mac's own display.",
    )
  return { ...env, DISPLAY: 'macos' }
}

/**
 * Runs `action` headless in `env` as it is, or for software or gpu on a private display started for
 * it (an Xvfb, or a headless sway for display wayland) with the render's Vulkan driver pinned, then
 * stops the display and removes what it ran in. On macOS, gpu draws on the Mac's own display.
 * @param options - Its options.
 * @param action - The action.
 * @returns The t.
 */
export async function withDisplay<T>(
  options: DisplayOptions,
  action: (env: Environment) => Promise<T>,
): Promise<T> {
  const { render, env, signal } = options
  if (render === 'headless') return action(env)
  if (process.platform === 'darwin') return action(macDisplay(options))
  const driver = vulkanDriver(render, env)
  requireGpuDriver(render, driver)
  const server: DisplayServer =
    options.display === 'wayland' ? swayServer(render, env) : xvfbServer(env)
  try {
    const [program, ...args] = server.command
    const child = spawn(program, args, {
      env: server.env,
      detached: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    // An abort while the server starts stops it; once the display is up, the action's own run
    // stops its process, and the display outlives it, so a copy stopped never first loses it.
    const stop = () => {
      stopGroup(child)
    }
    signal.addEventListener('abort', stop, { once: true })
    try {
      const ready = await readyLine(child, server.name)
      signal.removeEventListener('abort', stop)
      return await action({
        ...env,
        ...server.client(ready),
        VK_DRIVER_FILES: driver,
        VK_ICD_FILENAMES: driver,
      })
    } finally {
      signal.removeEventListener('abort', stop)
      await stopServer(child)
    }
  } finally {
    server.close?.()
  }
}
