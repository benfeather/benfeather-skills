// The image crop command: one box cut from each image, zoomed or resized, and the tiles laid out
// in one labelled image (PNG or JPEG) through ImageMagick.
import { mkdirSync, renameSync } from 'node:fs'
import { basename, join } from 'node:path'

import { ToolError, requireSuccess, run } from '@benfeather-skills/engine-runtime'
import { z } from 'zod'

import { define, jobOf, type Context } from '../core/operations.ts'
import { sheetCommand } from '../engine/visuals.ts'
import { outputPath, overwriteField } from '../output/output-path.ts'
import { boxHelp, resolveBox, type Box } from './box.ts'
import { imageArgument } from './paths.ts'
import { sheetFont } from './sheet-font.ts'

/** How a tile is scaled: by a factor, or to a width, with ImageMagick's filter of that name. */
export type Scale = Readonly<{ zoom?: number; width?: number; filter: 'Point' | 'Lanczos' }>

/** The magick arguments that cut, scale and caption one tile from `source` into `target`. */
export function tileCommand(
  tile: Readonly<{ source: string; box: Box | null; scale: Scale; caption: string }>,
  font: string | null,
  target: string,
): string[] {
  const { box, scale, caption } = tile
  const cut =
    box === null
      ? []
      : ['-crop', `${box.x1 - box.x0}x${box.y1 - box.y0}+${box.x0}+${box.y0}`, '+repage']
  const size =
    scale.zoom === undefined
      ? scale.width === undefined
        ? []
        : ['-filter', scale.filter, '-resize', `${scale.width}x`]
      : ['-filter', scale.filter, '-resize', `${scale.zoom * 100}%`]
  if (caption !== '' && (font === null || font === ''))
    throw new ToolError(
      'MISSING_FONT',
      'A captioned crop needs a font: set CONTACT_SHEET_FONT to a font file, or install fontconfig (fc-match).',
    )
  const text = caption.replaceAll('%', '%%').replace(/^@/u, '\\@')
  const label =
    caption === ''
      ? []
      : [
          '-font',
          font ?? '',
          '-pointsize',
          '18',
          '-fill',
          'white',
          '-undercolor',
          '#000000a0',
        ].concat(['-gravity', 'northwest', '-annotate', '+8+8', ` ${text} `])
  return ['magick', `${tile.source}[0]`, '-alpha', 'off', '-colorspace', 'sRGB', ...cut].concat(
    size,
    label,
    ['-depth', '8', `PNG24:${target}`],
  )
}

const magickOptions = (ctx: Context) => ({ cwd: ctx.ws.root, env: ctx.env, signal: ctx.signal })

/** The image's width and height, by magick identify. */
async function imageSize(ctx: Context, source: string): Promise<readonly [number, number]> {
  const result = requireSuccess(
    await run(['magick', 'identify', '-format', '%w %h', `${source}[0]`], magickOptions(ctx)),
  )
  const [width = 0, height = 0] = result.output.trim().split(/\s+/u).map(Number)
  return [width, height]
}

type CropInput = Readonly<{
  images: readonly string[]
  box?: string | undefined
  scale: Scale
  label: boolean
  columns?: number | undefined
  /** The resolved path to write. */
  output: string
  quality: number
}>

/** Writes each image's tile into the job's folder, in order. */
async function writeTiles(
  ctx: Context,
  input: CropInput,
): Promise<{ tiles: string[]; boxes: string[] }> {
  const folder = join(jobOf(ctx).directory, 'crops')
  mkdirSync(folder, { recursive: true })
  const font = await sheetFont(ctx)
  const tiles: string[] = []
  const boxes: string[] = []
  for (const [index, argument] of input.images.entries()) {
    const { source, label } = imageArgument(ctx, argument)
    const [width, height] = input.box === undefined ? [0, 0] : await imageSize(ctx, source)
    const box = input.box === undefined ? null : resolveBox(input.box, width, height)
    const caption = label === '' ? (input.label ? basename(source) : '') : label
    const target = join(folder, `${String(index).padStart(4, '0')}.png`)
    requireSuccess(
      await run(
        tileCommand({ source, box, scale: input.scale, caption }, font, target),
        magickOptions(ctx),
      ),
    )
    tiles.push(target)
    boxes.push(box === null ? 'whole' : `${box.x0},${box.y0},${box.x1},${box.y1}`)
  }
  return { tiles, boxes }
}

async function crop(ctx: Context, input: CropInput) {
  const { output } = input
  const { tiles, boxes } = await writeTiles(ctx, input)
  const columns = input.columns ?? Math.ceil(Math.sqrt(tiles.length))
  const sheet = join(jobOf(ctx).directory, 'crop-sheet.png')
  if (tiles.length > 1)
    requireSuccess(await run(sheetCommand(tiles, columns, sheet), magickOptions(ctx)))
  const laid = tiles.length > 1 ? sheet : (tiles[0] ?? sheet)
  if (/\.png$/iu.test(output)) renameSync(laid, output)
  else
    requireSuccess(
      await run(['magick', laid, '-quality', String(input.quality), output], magickOptions(ctx)),
    )
  jobOf(ctx).artifact(output)
  return { output, images: tiles.length, columns: Math.min(columns, tiles.length), boxes }
}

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
