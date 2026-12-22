import { fullOutput, ToolError, type ProcessResult } from '@benfeather-skills/engine-runtime'

import type { Display } from './display-server.ts'
import { withDisplay } from './private-display.ts'
import { displayFailure } from './no-display.ts'
import type { Environment, Render } from './visuals.ts'

export { embeddedVersion } from './mac-embedded.ts'
export { displayArgs, workingDriver } from './private-display.ts'
export type { Environment, Render } from './visuals.ts'

const gpuFallback = /switching to OpenGL|^.*(?:Vulkan|OpenGL (?:API|ES)).*\bllvmpipe\b.*$/imu

/**
 * The part of Godot's output that says it draws in software, or left the GPU's driver for OpenGL.
 * @param output - Its output.
 * @returns The line, or undefined.
 */
export const gpuFallbackIn = (output: string): string | undefined => gpuFallback.exec(output)?.[0]

/**
 * The refusal of a Godot asked to draw on the GPU that fell back from it.
 * @param fallback - What its output says (gpuFallbackIn).
 * @param log - Its log.
 * @returns RENDERER_UNAVAILABLE.
 */
export const gpuUnavailable = (fallback: string, log: ProcessResult['log']): ToolError =>
  new ToolError(
    'RENDERER_UNAVAILABLE',
    `Godot could not use the requested GPU: ${fallback}. Check the Vulkan driver with godot-cli doctor.`,
    { log },
  )

/**
 * Fails a run whose Godot could not reach the private display started for it.
 * @param display - The run's environment, which names the display.
 * @param result - The run's result.
 * @throws ToolError DISPLAY_LOST, with Godot's line and its log.
 */
function requireDisplay(display: Environment, result: ProcessResult): void {
  const line = displayFailure.exec(fullOutput(result))?.[0]
  if (line === undefined) return
  const name = display['WAYLAND_DISPLAY'] ?? display['DISPLAY']
  throw new ToolError(
    'DISPLAY_LOST',
    `Godot could not reach ${name}, the private display started for its run: ${line}. Its log: ${result.log}.`,
    { log: result.log },
    { retryable: true },
  )
}

/** The run options that stop a process at a line of its output, to spread into them. */
export type FailOn = Readonly<{ failPattern?: RegExp }>

/**
 * Runs a process on its requested display, failing one that could not reach it, and stops GPU runs
 * that fall back to software: `action` runs it with the display's environment and the run options
 * that stop it (FailOn).
 * @param options - Its options.
 * @param action - The action.
 * @returns The process result.
 */
export function runOnDisplay(
  options: Readonly<{
    render: Render
    /** X11 unless given. */
    display?: Display | undefined
    env: Environment
    signal: AbortSignal
    failPattern?: RegExp | undefined
  }>,
  action: (env: Environment, failOn: FailOn) => Promise<ProcessResult>,
): Promise<ProcessResult> {
  const { render, failPattern } = options
  return withDisplay(options, async (display) => {
    if (render !== 'gpu') {
      const plain = await action(display, failPattern === undefined ? {} : { failPattern })
      if (render !== 'headless') requireDisplay(display, plain)
      return plain
    }
    const pattern =
      failPattern === undefined
        ? gpuFallback
        : new RegExp(`${failPattern.source}|${gpuFallback.source}`, 'imu')
    const result = await action(display, { failPattern: pattern })
    requireDisplay(display, result)
    const fallback = gpuFallbackIn(fullOutput(result))
    if (fallback !== undefined) throw gpuUnavailable(fallback, result.log)
    return result
  })
}
