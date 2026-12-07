// The images a contact sheet tiles, found before anything is drawn, so a sheet never replaces one.
import { existsSync, realpathSync } from 'node:fs'

import { ToolError } from '@benfeather-skills/engine-runtime'

import type { Context } from '../core/operations.ts'
import { imageArgument } from './paths.ts'

/** One image a sheet tiles: its file, and the caption its argument gave it. */
export type SheetImage = Readonly<{ source: string; label: string }>

/**
 * Each image argument's file and label (imageArgument), refusing a sheet written over one of them:
 * a sheet under a .tmp/ folder is replaced freely, which would replace that image with a sheet of
 * the rest.
 *
 * @param ctx - The checkout and environment the images are found in.
 * @param images - The image arguments, as the caller gave them.
 * @param output - The sheet's resolved path (outputPath).
 * @returns The images, in order.
 * @throws ToolError OUTPUT_IS_IMAGE when the output is one of the images; imageArgument's refusals
 *   for an image it can't find or may not read.
 */
export function sheetImages(
  ctx: Context,
  images: readonly string[],
  output: string,
): readonly SheetImage[] {
  const found = images.map((argument) => imageArgument(ctx, argument))
  const written = existsSync(output) ? realpathSync(output) : undefined
  const clash = images[found.findIndex((image) => realpathSync(image.source) === written)]
  if (clash !== undefined)
    throw new ToolError(
      'OUTPUT_IS_IMAGE',
      `The sheet's output, ${output}, is also an image to tile (${clash}), and writing the sheet would replace it: name another --out, or give no --out to write sheet.png in the job's folder.`,
    )
  return found
}
