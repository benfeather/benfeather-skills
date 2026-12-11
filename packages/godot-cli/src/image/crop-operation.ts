// The image crop command: its arguments, read into what crop.ts cuts.
import { ToolError } from '@benfeather-skills/engine-runtime'
import { z } from 'zod'

import { define } from '../core/operations.ts'
import { outputPath, overwriteField } from '../output/output-path.ts'
import { boxHelp } from './box.ts'
import { crop } from './crop.ts'

define({
  name: 'image crop',
  description:
    "Cut one box out of each image, optionally zoom it (nearest-neighbour by default, to see pixels) or resize it to a width (Lanczos by default), and write one image: the tile itself for one input, else the tiles laid out in a grid, in order. Images given as PATH=LABEL are captioned LABEL; label captions the rest with their file names. The output's extension picks its format: .png, or .jpg at quality. Covers a zoomed crop of a detail, the same region across several shots, and a resized 2x2 sheet as JPEG. Paths as image sheet takes them.",
  schema: z
    .object({
      images: z
        .array(z.string())
        .min(1)
        .describe('The images, in order, as image sheet takes them; append =LABEL to caption one.'),
      box: z
        .string()
        .optional()
        .describe(`The box to cut from each image, ${boxHelp} The whole image unless given.`),
      zoom: z.coerce
        .number()
        .positive()
        .max(32)
        .optional()
        .describe('Scale each tile by this factor, such as 3.'),
      width: z.coerce
        .number()
        .int()
        .positive()
        .optional()
        .describe('Resize each tile to this width in pixels, keeping its aspect.'),
      filter: z
        .enum(['nearest', 'lanczos'])
        .optional()
        .describe('The resampling filter; nearest for zoom and lanczos for width unless given.'),
      label: z
        .boolean()
        .default(false)
        .describe('Caption each tile given no =LABEL with its file name.'),
      columns: z.coerce
        .number()
        .int()
        .positive()
        .optional()
        .describe('Tiles in a row; about a square grid unless given (2 for 4 images).'),
      out: z
        .string()
        .optional()
        .describe(
          "The image to write (.png or .jpg), or a folder (ending in /, existing, or with no extension) to write crop.png in, where image sheet writes; crop.png in the job's folder unless given. An existing file under a .tmp/ folder is replaced; elsewhere it is refused (OUTPUT_EXISTS) unless --overwrite.",
        ),
      quality: z.coerce
        .number()
        .int()
        .min(1)
        .max(100)
        .default(85)
        .describe('JPEG quality; default 85.'),
      overwrite: overwriteField,
    })
    .strict(),
  positional: ['images'],
  job: true,
  dev: true,
  handler: (ctx, input) => {
    if (input.zoom !== undefined && input.width !== undefined)
      throw new ToolError('INVALID_ARGUMENT', 'Give zoom or width, not both.')
    const filter = input.filter ?? (input.zoom === undefined ? 'lanczos' : 'nearest')
    return crop(ctx, {
      ...input,
      output: outputPath(ctx, {
        asked: input.out,
        name: 'crop.png',
        kind: 'file',
        overwrite: input.overwrite,
        relativeTo: 'shell',
      }),
      scale: {
        ...(input.zoom === undefined ? {} : { zoom: input.zoom }),
        ...(input.width === undefined ? {} : { width: input.width }),
        filter: filter === 'nearest' ? 'Point' : 'Lanczos',
      },
    })
  },
})
