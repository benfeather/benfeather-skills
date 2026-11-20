// What the scene commands share: the render and resolution options and the output folder.
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'

import { z } from 'zod'

import { writablePath } from '../core/context.ts'
import { jobOf, type Context } from '../core/operations.ts'
import { vulkanPinning } from '../engine/visuals.ts'

export const drawnRender = z
  .enum(['software', 'gpu'])
  .default('software')
  .describe(
    `How it draws, on a private Xvfb display: software (lavapipe, Vulkan on the CPU, present wherever Mesa is) or gpu (the graphics card's Vulkan). Default software. Never headless, which draws nothing. gpu takes the machine's GPU lease, waiting its turn for it; run under image compare-builds or an extension operation, it needs that parent started with --mode gpu, or it fails GPU_NOT_INHERITED. ${vulkanPinning}`,
  )
export const resolution = z
  .string()
  .regex(/^\d+x\d+$/u, 'WIDTHxHEIGHT, such as 1280x720')
  .optional()

/** The output folder: the one given, else a folder in the job's own. */
export function outputFolder(ctx: Context, given: string | undefined, name: string): string {
  const folder =
    given === undefined ? join(jobOf(ctx).directory, name) : writablePath(ctx.ws, given)
  mkdirSync(folder, { recursive: true })
  return folder
}

/** The engine arguments that size the window, none when the project's own size is kept. */
export const resolutionArgs = (size: string | undefined): string[] =>
  size === undefined ? [] : ['--resolution', size]
