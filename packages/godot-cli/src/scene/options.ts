// What the scene commands share: the render and resolution options.
import { z } from 'zod'

import { vulkanPinning } from '../engine/visuals.ts'

export { displayField } from '../engine/visuals.ts'

export const drawnRender = z
  .enum(['software', 'gpu'])
  .default('software')
  .describe(
    `How it draws, on a private display (display picks X11 or Wayland): software (lavapipe, Vulkan on the CPU, present wherever Mesa is) or gpu (the graphics card's Vulkan). Default software, which macOS lacks: give gpu there. Never headless, which draws nothing. gpu takes the machine's GPU lease, waiting its turn for it; run under an extension operation, it needs that parent started with --mode gpu, or it fails GPU_NOT_INHERITED. ${vulkanPinning}`,
  )
/** An output folder's rule, as each scene command's --out states it. */
export const folderRule =
  'An existing folder holding files under a .tmp/ folder is written among; elsewhere it is refused (OUTPUT_EXISTS) unless --overwrite. From a worktree it may be under the .tmp of the main checkout or a checkout holding this one.'

export const resolution = z
  .string()
  .regex(/^\d+x\d+$/u, 'WIDTHxHEIGHT, such as 1280x720')
  .optional()

/**
 * The engine arguments that size the window, none when the project's own size is kept.
 * @param size - The size.
 * @returns The engine arguments that size the window, none when the project's own size is kept.
 */
export const resolutionArgs = (size: string | undefined): string[] =>
  size === undefined ? [] : ['--resolution', size]
