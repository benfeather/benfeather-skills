import { copyFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs'
import { basename, join } from 'node:path'

import { ToolError, run, requireSuccess } from '@benfeather-skills/engine-runtime'
import { z } from 'zod'

import { define, jobOf, type Context } from '../core/operations.ts'
import { sheetFont } from '../image/sheet-font.ts'
import { sheetImages, type SheetImage } from '../image/sheet-images.ts'
import { outputPath, overwriteField } from '../output/output-path.ts'
import { displays } from './display-server.ts'

/** How copies of the engine draw: headless, or on a private display with software Vulkan or the GPU. */
export const renders = ['headless', 'software', 'gpu'] as const
/** One of renders. */
export type Render = (typeof renders)[number]
/** Environment variables, as a run or a copy reads them. */
export type Environment = Readonly<Record<string, string | undefined>>

const icdDirectories = [
  '/run/opengl-driver/share/vulkan/icd.d',
  '/usr/share/vulkan/icd.d',
  '/etc/vulkan/icd.d',
]

/**
 * The option that picks a drawn run's private display, as engine run and the scene commands give
 * it.
 */
export const displayField = z
  .enum(displays)
  .default('x11')
  .describe(
    'The private display a drawn run opens (Linux): x11 (the default), an Xvfb; or wayland, a headless sway compositor in a runtime folder of its own, with no session bus or portal, and Godot on its Wayland driver, for a run that needs a real Wayland window. Either is started for the run and removed after it; never build a Wayland session by hand. macOS has neither: leave it unset there.',
  )

/** What a drawn run's options say of its Vulkan driver, which withDisplay pins. */
export const vulkanPinning =
  "A drawn run pins its Vulkan driver itself (VK_ICD_FILENAMES and VK_DRIVER_FILES), so setting either has no effect, and Godot's --gpu-index chooses only among that driver's devices: GODOT_CLI_VULKAN_GPU (gpu) or GODOT_CLI_VULKAN_SOFTWARE (software) names the ICD JSON to draw with instead."

/**
 * The Vulkan driver (its ICD JSON) a mode draws with: the override's, else the first installed.
 * @param mode - The mode.
 * @param env - The environment it runs under.
 * @param folders - The folders Vulkan reads its drivers from.
 * @returns The Vulkan driver.
 */
export function vulkanDriver(
  mode: Exclude<Render, 'headless'>,
  env: Environment,
  folders: readonly string[] = icdDirectories,
): string {
  const override = mode === 'gpu' ? env['GODOT_CLI_VULKAN_GPU'] : env['GODOT_CLI_VULKAN_SOFTWARE']
  const pattern = mode === 'gpu' ? /nvidia.*json$/u : /lvp.*json$/u
  const driver =
    override ??
    folders.flatMap((dir) =>
      existsSync(dir)
        ? readdirSync(dir)
            .filter((file) => pattern.test(file))
            .map((file) => join(dir, file))
        : [],
    )[0]
  if (driver === undefined || driver === '' || !existsSync(driver))
    throw new ToolError(
      'RENDERER_UNAVAILABLE',
      'No matching Vulkan ICD. Set GODOT_CLI_VULKAN_SOFTWARE or GODOT_CLI_VULKAN_GPU to its JSON path.',
    )
  return driver
}

/**
 * The magick arguments that size one of `count` tiles and caption it with `label` in `font`.
 * @param native - Whether native.
 * @param count - The count.
 * @param label - The label.
 * @param font - The font.
 * @returns The magick arguments that size one of `count` tiles and caption it with `label` in
 *   `font`.
 */
export function tileArguments(
  native: boolean,
  count: number,
  label: string,
  font: string | null,
): string[] {
  const size = native
    ? []
    : [
        '-resize',
        count === 1 ? '960x>' : '480x270>',
        ...(count > 1 ? ['-background', 'black', '-gravity', 'center', '-extent', '480x270'] : []),
      ]
  if (label === '') return size
  if (font === null || font === '')
    throw new ToolError(
      'MISSING_FONT',
      'A captioned sheet needs a font: set CONTACT_SHEET_FONT to a font file, or install fontconfig (fc-match).',
    )
  return [
    ...size,
    '-font',
    font,
    '-pointsize',
    '18',
    '-fill',
    'white',
    '-undercolor',
    '#000000a0',
    '-gravity',
    'northwest',
    '-annotate',
    '+8+8',
    ` ${label} `,
  ]
}

/**
 * A tile's caption: its label, else its file's name when asked, escaped for magick's -annotate.
 * @param label - The label.
 * @param source - The source.
 * @param names - Whether names.
 * @returns A tile's caption.
 */
function caption(label: string, source: string, names: boolean): string {
  return (label === '' && names ? basename(source) : label)
    .replaceAll('%', '%%')
    .replace(/^@/u, '\\@')
}

/**
 * The magick montage that lays tiles out in a grid at most `columns` wide.
 * @param paths - The paths.
 * @param columns - The columns.
 * @param output - The output.
 * @returns The magick montage that lays tiles out in a grid at most `columns` wide.
 */
export function sheetCommand(paths: readonly string[], columns: number, output: string): string[] {
  return [
    'magick',
    'montage',
    ...paths,
    '-tile',
    `${Math.min(columns, paths.length)}x`,
    '-geometry',
    '+2+2',
    '-background',
    '#202020',
    '-depth',
    '8',
    `PNG24:${output}`,
  ]
}

/** What image sheet writes, from which images, and how it lays them out. */
export type SheetInput = Readonly<{
  /**
   * The sheet, or a folder to write sheet.png in; a relative path is the shell's. None writes
   * sheet.png in the job's folder.
   */
  out?: string | undefined
  /** Whether to replace a sheet outside a .tmp/ folder (outputPath). */
  overwrite: boolean
  images: readonly string[]
  names: boolean
  native: boolean
  columns: number
}>

async function writeTile(
  ctx: Context,
  input: SheetInput,
  image: SheetImage,
  tile: Readonly<{ target: string; font: string | null }>,
): Promise<void> {
  const { source, label } = image
  const size = tileArguments(
    input.native,
    input.images.length,
    caption(label, source, input.names),
    tile.font,
  )
  requireSuccess(
    await run(
      [
        'magick',
        `${source}[0]`,
        '-alpha',
        'off',
        '-colorspace',
        'sRGB',
        ...size,
        '-type',
        'TrueColor',
        '-depth',
        '8',
        `PNG24:${tile.target}`,
      ],
      { cwd: ctx.ws.root, env: ctx.env, signal: ctx.signal },
    ),
  )
}

/**
 * Draws a contact sheet of the images at `out` (outputPath: a folder takes sheet.png, none the
 * job's folder), each tile shrunk unless native and captioned with its label, or its name when
 * asked.
 *
 * @param ctx - The operation's context.
 * @param input - The input.
 * @returns Where it wrote the sheet, and how many images it holds.
 * @throws ToolError from outputPath and sheetImages (OUTPUT_IS_IMAGE), before anything is drawn.
 */
export async function contactSheet(
  ctx: Context,
  input: SheetInput,
): Promise<{ output: string; images: number }> {
  const output = outputPath(ctx, {
    asked: input.out,
    name: 'sheet.png',
    kind: 'file',
    overwrite: input.overwrite,
    relativeTo: 'shell',
  })
  const images = sheetImages(ctx, input.images, output)
  const job = jobOf(ctx)
  const tiles = join(job.directory, 'tiles')
  mkdirSync(tiles, { recursive: true })
  const paths: string[] = []
  const font = await sheetFont(ctx)
  for (const [index, image] of images.entries()) {
    const target = join(tiles, `${String(index).padStart(4, '0')}.png`)
    // oxlint-disable-next-line eslint/no-await-in-loop -- one image process at a time
    await writeTile(ctx, input, image, { target, font })
    paths.push(target)
  }
  const options = { cwd: ctx.ws.root, env: ctx.env, signal: ctx.signal }
  const [only] = paths
  if (paths.length === 1 && only !== undefined) copyFileSync(only, output)
  else requireSuccess(await run(sheetCommand(paths, input.columns, output), options))
  job.artifact(output)
  return { output, images: input.images.length }
}

define({
  name: 'image sheet',
  description:
    "Shrink one screenshot to 960 px wide, or tile several into one labelled contact sheet. View the sheet instead of each full-size shot, to save context. Every word is an image and the sheet is --out (image sheet --out .tmp/sheet.png .tmp/shots/*.png); without --out it is sheet.png in the job's folder, which the result names. Relative paths are taken from the shell's directory, as its globs are; user:// paths from the project's user data folder, where scenarios save shots given no --out. It returns once the sheet is written or has failed; a failure ends with job: ID failed: CODE.",
  schema: z
    .object({
      out: z
        .string()
        .optional()
        .describe(
          "The PNG to write, or a folder (ending in /, existing, or with no extension) to write sheet.png in: in this checkout or (from a worktree) under the .tmp of the main checkout or a checkout holding this one; its folder is created. sheet.png in the job's folder unless given; the result names the path. An existing file under a .tmp/ folder is replaced; elsewhere it is refused (OUTPUT_EXISTS) unless --overwrite is given. One of the images is refused (OUTPUT_IS_IMAGE).",
        ),
      images: z
        .array(z.string())
        .min(1)
        .describe(
          "Images to tile, in order: every positional word, so a glob (image sheet .tmp/shots/*.png) names only images, in this checkout, in the project's user:// folder (a user:// path or its resolved one, such as a scenario's shots given no --out) or (from a worktree) anywhere in the main checkout or a checkout holding this one; append =LABEL to a path to caption its tile.",
        ),
      names: z
        .boolean()
        .default(false)
        .describe('Caption each tile given no label with its file name; false leaves them bare.'),
      native: z
        .boolean()
        .default(false)
        .describe(
          'Keep each tile at its own size, for crops; false shrinks one image to 960 px wide, or each tile to fit 480x270.',
        ),
      columns: z.coerce
        .number()
        .int()
        .positive()
        .default(3)
        .describe('Tiles in a row; 3 unless given.'),
      overwrite: overwriteField,
    })
    .strict(),
  positional: ['images'],
  job: true,
  dev: true,
  handler: (ctx, input) => contactSheet(ctx, input),
})
