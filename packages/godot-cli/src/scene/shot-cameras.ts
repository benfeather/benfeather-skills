// The cameras a scene shot draws from: the scene's own by path, or temporary ones placed by
// --at and aimed by --look (gd/shot_camera.gd rolls them).
import { ToolError } from '@benfeather-skills/engine-runtime'
import { z } from 'zod'

import { present } from '../core/narrow.ts'

const point = z.string().regex(/^-?[\d.]+,-?[\d.]+,-?[\d.]+$/u, 'x,y,z, such as 0,4,8')

/**
 * X,y,z as three numbers.
 * @param text - The text.
 * @returns What it gives.
 */
const coordinates = (text: string) => text.split(',').map(Number)

/** Scene shot's camera options: named cameras, and at/look pairs that place temporary ones. */
export const cameraFields = {
  camera: z
    .array(z.string())
    .default([])
    .describe('An existing Camera3D or Camera2D, by its path from the scene root (repeatable).'),
  at: z
    .array(point)
    .default([])
    .describe('A temporary Camera3D at x,y,z (repeatable; pair each with a look).'),
  look: z
    .array(point)
    .default([])
    .describe(
      'The x,y,z the matching at camera looks at. The camera stays upright, so the top of the shot leans the way the look leans, however near vertical (a look straight down nudged toward -z puts -z at the top); a look straight up or down puts -z (north) at the top.',
    ),
}

/**
 * The cameras to shoot from: each named one, then a temporary one per at/look pair.
 * @param cameras - The cameras.
 * @param at - Where it is.
 * @param look - The look.
 * @returns The cameras to shoot from.
 */
export function shotCameras(
  cameras: readonly string[],
  at: readonly string[],
  look: readonly string[],
): Record<string, unknown>[] {
  if (at.length !== look.length)
    throw new ToolError('INVALID_ARGUMENT', 'Each --at needs a --look, in the same order.')
  return [
    ...cameras.map((path) => ({ label: path, path })),
    ...at.map((from, index) => ({
      label: `at ${from} look ${look[index]}`,
      at: coordinates(from),
      look: coordinates(present(look[index], `--look for --at ${from}`)),
    })),
  ]
}
