// image crop's work: one box cut from each image, zoomed or resized, and the tiles laid out in one
// labelled image (PNG or JPEG) through ImageMagick.
import { mkdirSync, renameSync } from 'node:fs'
import { basename, join } from 'node:path'

import { ToolError, requireSuccess, run } from '@benfeather-skills/engine-runtime'

import { present } from '../core/narrow.ts'
import { jobOf, type Context } from '../core/operations.ts'
import { sheetCommand } from '../engine/visuals.ts'
import { resolveBox, type Box } from './box.ts'
import { imageSize, magickOptions } from './magick.ts'
import { imageArgument } from './paths.ts'
import { sheetFont } from './sheet-font.ts'

/** How a tile is scaled: by a factor, or to a width, with ImageMagick's filter of that name. */
export type Scale = Readonly<{ zoom?: number; width?: number; filter: 'Point' | 'Lanczos' }>

/**
 * The font a caption is drawn in.
 *
 * @param font - The sheets' font file, if there is one.
 * @returns It.
 * @throws ToolError MISSING_FONT when there is none.
 */
function captionFont(font: string | null): string {
  if (font === null || font === '')
    throw new ToolError(
      'MISSING_FONT',
      'A captioned crop needs a font: set CONTACT_SHEET_FONT to a font file, or install fontconfig (fc-match).',
    )
  return font
}

/**
 * The magick arguments that cut, scale and caption one tile from `source` into `target`.
 * @param tile - The tile.
 * @param font - The font.
 * @param target - The target.
 * @returns The magick arguments that cut, scale and caption one tile from `source` into `target`.
 */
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
  const text = caption.replaceAll('%', '%%').replace(/^@/u, '\\@')
  const label =
    caption === ''
      ? []
      : [
          '-font',
          captionFont(font),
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

/** What image crop cuts, how, and where it writes. */
export type CropInput = Readonly<{
  images: readonly string[]
  box?: string | undefined
  scale: Scale
  label: boolean
  columns?: number | undefined
  /** The resolved path to write. */
  output: string
  quality: number
}>

/**
 * Writes each image's tile into the job's folder, in order.
 * @param ctx - The operation's context.
 * @param input - The input.
 * @returns What it gives.
 */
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
    // oxlint-disable-next-line eslint/no-await-in-loop -- one image process at a time
    const [width, height] = input.box === undefined ? [0, 0] : await imageSize(ctx, source)
    const box = input.box === undefined ? null : resolveBox(input.box, width, height)
    const caption = label === '' ? (input.label ? basename(source) : '') : label
    const target = join(folder, `${String(index).padStart(4, '0')}.png`)
    requireSuccess(
      // oxlint-disable-next-line eslint/no-await-in-loop -- one image process at a time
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

/**
 * Cuts, scales and lays out the images' tiles, and writes the result.
 *
 * @param ctx - The operation's context.
 * @param input - What to crop, and where to write it.
 * @returns The output, how many images it holds in how many columns, and each tile's box.
 */
export async function crop(
  ctx: Context,
  input: CropInput,
): Promise<{ output: string; images: number; columns: number; boxes: string[] }> {
  const { output } = input
  const { tiles, boxes } = await writeTiles(ctx, input)
  const columns = input.columns ?? Math.ceil(Math.sqrt(tiles.length))
  const sheet = join(jobOf(ctx).directory, 'crop-sheet.png')
  const laid = tiles.length === 1 ? present(tiles[0], 'a tile') : sheet
  if (laid === sheet)
    requireSuccess(await run(sheetCommand(tiles, columns, sheet), magickOptions(ctx)))
  if (/\.png$/iu.test(output)) renameSync(laid, output)
  else
    requireSuccess(
      await run(['magick', laid, '-quality', String(input.quality), output], magickOptions(ctx)),
    )
  jobOf(ctx).artifact(output)
  return { output, images: tiles.length, columns: Math.min(columns, tiles.length), boxes }
}
