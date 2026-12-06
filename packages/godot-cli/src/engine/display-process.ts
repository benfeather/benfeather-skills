import { fullOutput, ToolError, type ProcessResult } from 'dev-runtime'

import { withDisplay } from './private-display.ts'
import type { Environment, Render } from './visuals.ts'

export type { Environment, Render } from './visuals.ts'

const gpuFallback = /switching to OpenGL|^.*(?:Vulkan|OpenGL (?:API|ES)).*\bllvmpipe\b.*$/imu

/** Runs a process on its requested display and stops GPU runs that fall back to software. */
export function runOnDisplay(
  options: Readonly<{
    render: Render
    env: Environment
    signal: AbortSignal
    failPattern?: RegExp | undefined
  }>,
  action: (env: Environment, failPattern: RegExp | undefined) => Promise<ProcessResult>,
): Promise<ProcessResult> {
  const { render, env, signal, failPattern } = options
  return withDisplay(render, env, signal, async (display) => {
    if (render !== 'gpu') return action(display, failPattern)
    const pattern =
      failPattern === undefined
        ? gpuFallback
        : new RegExp(`${failPattern.source}|${gpuFallback.source}`, 'imu')
    const result = await action(display, pattern)
    const fallback = gpuFallback.exec(fullOutput(result))?.[0]
    if (fallback !== undefined)
      throw new ToolError(
        'RENDERER_UNAVAILABLE',
        `Godot could not use the requested GPU: ${fallback}. Check the Vulkan driver with godot-dev doctor.`,
        { log: result.log },
      )
    return result
  })
}
