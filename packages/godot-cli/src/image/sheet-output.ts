// image sheet stamps each sheet it writes with a PNG comment, which is how it tells its own sheet,
// free to redraw, from any other image at the output path, which it keeps unless told otherwise.
import { existsSync } from 'node:fs'

import { ToolError, run } from 'dev-runtime'

import type { Context } from '../core/operations.ts'
import { imageOutput } from './paths.ts'

/** The comment each sheet carries, which tells one image sheet may write over from any image. */
const sheetComment = 'godot-dev image sheet'

/**
 * The magick command that writes a laid-out image to the output as a stamped sheet. It is a step of
 * its own because montage drops any comment it is given.
 */
export function stampCommand(laid: string, output: string): string[] {
  return ['magick', laid, '-set', 'comment', sheetComment, `PNG24:${output}`]
}

/**
 * Checks the output may be written: it is new, a sheet image sheet stamped, or overwrite is given.
 *
 * @param given - The output path as the caller named it.
 * @param overwrite - Whether to write over any image there, stamped or not.
 * @throws ToolError OUTPUT_EXISTS when another image is there and overwrite isn't given: most often
 *   a glob's first image, taken as the output, which writing would lose.
 */
export async function requireWritableOutput(
  ctx: Context,
  given: string,
  overwrite: boolean,
): Promise<void> {
  const output = imageOutput(ctx, given)
  if (overwrite || !existsSync(output)) return
  const comment = await run(['magick', 'identify', '-format', '%c', `${output}[0]`], {
    cwd: ctx.ws.root,
    env: ctx.env,
    signal: ctx.signal,
  })
  if (comment.exitCode === 0 && comment.output.includes(sheetComment)) return
  throw new ToolError(
    'OUTPUT_EXISTS',
    `${given} exists and isn't a sheet image sheet wrote, so it won't write over it. The first path is the sheet to write (image sheet OUTPUT IMAGE...), so a glob given alone loses its first image: name a new path before the images, or pass --overwrite to replace ${given}.`,
  )
}
