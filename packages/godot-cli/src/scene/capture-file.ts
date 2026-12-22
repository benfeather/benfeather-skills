// What a views file (scene views) and a path file (scene walk) share: the scene, the setup hook,
// the lens and the settle's tuning, and how either file is read.
import { readFileSync } from 'node:fs'

import { ToolError } from '@benfeather-skills/engine-runtime'
import { z } from 'zod'

import { localPath } from '../core/context.ts'
import { valueAt } from '../core/narrow.ts'
import type { Context } from '../core/operations.ts'

/** A JSON x, y, z. */
export const vec3 = z.tuple([z.number(), z.number(), z.number()]).readonly()

/** The fields both files take beside their views or segments. */
export const captureFileFields = {
  $schema: z.string().optional(),
  scene: z.string().describe('The scene: res://levels/arena.tscn, or its path in the project.'),
  setup: z.string().optional().describe('The setup hook script; --setup overrides it.'),
  fov: z.number().gt(0).lt(180).default(75).describe("The camera's vertical field of view."),
  near: z.number().positive().default(0.05),
  far: z.number().positive().default(4000),
  settle: z
    .strictObject({
      block: z.int().positive(),
      every: z.int().positive(),
      luma: z.number().nonnegative(),
      chroma: z.number().nonnegative(),
      drift: z.number().nonnegative(),
      steady: z.int().positive(),
      cap: z.int().nonnegative(),
    })
    .partial()
    .default({})
    .describe(
      'Convergence settle tuning (gd/frame_settle.gd): block px, frames between samples, the luma and chroma steps (0-255) under which a sample is steady, the net luma change over the last steady steps that is a slow drift, the steady samples in a row that end the wait, and the frame cap, which a picture that only drifts may pass fourfold.',
    ),
  lead: z
    .strictObject({
      first: z.int().nonnegative(),
      each: z.int().nonnegative(),
      slack: z.int().nonnegative().default(120),
    })
    .partial({ first: true, each: true })
    .default({ slack: 120 })
    .describe(
      "Frames held before the settle starts sampling: the first view or cut (default 30), then each (default 10); and a walk's slack, frames its first run holds at each cut once settled so a repeat whose setup runs longer can still start the cut on the same frame (default 120).",
    ),
}

/**
 * The file at `given` in the project, parsed as JSON and read as `schema` says.
 *
 * @param ctx - The operation's context.
 * @param given - The file's path, res:// or in the project.
 * @param schema - What the file holds.
 * @returns The file's contents.
 * @throws ToolError INVALID_ARGUMENT naming the file and what is wrong with it.
 */
export function readCaptureFile<T>(ctx: Context, given: string, schema: z.ZodType<T>): T {
  const path = localPath(ctx.ws, given, true)
  let json: unknown
  try {
    json = JSON.parse(readFileSync(path, 'utf8'))
  } catch (error) {
    throw new ToolError('INVALID_ARGUMENT', `${given} is not JSON: ${String(error)}`)
  }
  const parsed = schema.safeParse(json)
  if (!parsed.success)
    throw new ToolError('INVALID_ARGUMENT', `${given}: ${z.prettifyError(parsed.error)}`)
  return parsed.data
}

/**
 * The lens the runner gives its camera.
 * @param file - The read file.
 * @returns Its near, far and fov.
 */
export const lensOf = (
  file: Readonly<{ fov: number; near: number; far: number }>,
): Record<string, number> => ({ fov: file.fov, near: file.near, far: file.far })

/**
 * The image size a WIDTHxHEIGHT resolution gives, each side a multiple of `multiple`.
 *
 * @param resolution - WIDTHxHEIGHT.
 * @param multiple - What each side must divide by.
 * @returns Its width and height.
 * @throws ToolError INVALID_ARGUMENT when a side does not divide by `multiple`.
 */
export function frameSize(resolution: string, multiple: number): readonly [number, number] {
  const sides = resolution.split('x').map(Number)
  const [width, height] = [valueAt(sides, 0), valueAt(sides, 1)]
  if (width % multiple !== 0 || height % multiple !== 0)
    throw new ToolError(
      'INVALID_ARGUMENT',
      `--resolution ${resolution}: each side must be a multiple of ${multiple}.`,
    )
  return [width, height]
}
