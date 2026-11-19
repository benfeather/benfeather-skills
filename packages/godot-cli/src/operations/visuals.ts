import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'

import { ToolError, stopGroup, run, requireSuccess } from 'dev-runtime'
import { z } from 'zod'

import { writablePath } from '../core/context.ts'
import { define, type Context } from '../core/operations.ts'
import { imageArgument } from './image-paths.ts'
import { sheetFont } from './sheet-font.ts'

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

/** What a drawn run's options say of its Vulkan driver, which withDisplay pins. */
export const vulkanPinning =
  "A drawn run pins its Vulkan driver itself (VK_ICD_FILENAMES and VK_DRIVER_FILES), so setting either has no effect, and Godot's --gpu-index chooses only among that driver's devices: GODOT_DEV_VULKAN_GPU (gpu) or GODOT_DEV_VULKAN_SOFTWARE (software) names the ICD JSON to draw with instead."

/** The Vulkan driver (its ICD JSON) a mode draws with: the override's, else the first installed. */
export function vulkanDriver(mode: Exclude<Render, 'headless'>, env: Environment): string {
  const override = mode === 'gpu' ? env['GODOT_DEV_VULKAN_GPU'] : env['GODOT_DEV_VULKAN_SOFTWARE']
  const pattern = mode === 'gpu' ? /nvidia.*json$/u : /lvp.*json$/u
  const driver =
    override ??
    icdDirectories.flatMap((dir) =>
      existsSync(dir)
        ? readdirSync(dir)
            .filter((file) => pattern.test(file))
            .map((file) => join(dir, file))
        : [],
    )[0]
  if (driver === undefined || driver === '' || !existsSync(driver))
    throw new ToolError(
      'RENDERER_UNAVAILABLE',
      'No matching Vulkan ICD. Set GODOT_DEV_VULKAN_SOFTWARE or GODOT_DEV_VULKAN_GPU to its JSON path.',
    )
  return driver
}

/** The display number Xvfb prints once it is ready; fails if it exits, or can't start, first. */
function displayNumber(child: ChildProcess): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new ToolError('DISPLAY_TIMEOUT', 'Xvfb did not provide a display.'))
    }, 10000)
    child.stdout?.once('data', (data: Buffer) => {
      clearTimeout(timer)
      resolve(data.toString().trim())
    })
    child.once('error', (error) => {
      clearTimeout(timer)
      reject(new ToolError('DISPLAY_UNAVAILABLE', String(error)))
    })
    child.once('exit', () => {
      clearTimeout(timer)
      reject(new ToolError('DISPLAY_UNAVAILABLE', 'Xvfb exited before becoming ready.'))
    })
  })
}

/**
 * Fails, saying where it comes from, when Xvfb, the private display a drawn run needs, isn't on
 * PATH.
 */
export function requireXvfb(env: Environment): void {
  if (Bun.which('Xvfb', { PATH: env['PATH'] ?? '' }) === null)
    throw new ToolError(
      'DISPLAY_UNAVAILABLE',
      "Xvfb is not on PATH, and a drawn run or a worktree's editor needs it. godot-dev's Nix package puts it on its PATH on Linux, as a project's dev shell may; otherwise install xorg-server (Xvfb) on the machine.",
    )
}

export async function withDisplay<T>(
  mode: Render,
  env: Environment,
  signal: AbortSignal,
  action: (env: Environment) => Promise<T>,
): Promise<T> {
  if (mode === 'headless') return action(env)
  const driver = vulkanDriver(mode, env)
  requireXvfb(env)
  const child = spawn(
    'Xvfb',
    ['-displayfd', '1', '-screen', '0', '1920x1080x24', '-nolisten', 'tcp'],
    { env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] },
  )
  // An abort while Xvfb starts stops it; once the display is up, the action's own run stops its
  // process, and the display outlives it, so a copy stopped never first loses its display.
  const stop = () => {
    stopGroup(child)
  }
  signal.addEventListener('abort', stop, { once: true })
  try {
    const number = await displayNumber(child)
    signal.removeEventListener('abort', stop)
    return await action({
      ...env,
      DISPLAY: `:${number}`,
      WAYLAND_DISPLAY: undefined,
      VK_DRIVER_FILES: driver,
      VK_ICD_FILENAMES: driver,
    })
  } finally {
    stopGroup(child, 'SIGKILL')
    signal.removeEventListener('abort', stop)
  }
}

/** The magick arguments that size one of `count` tiles and caption it with `label` in `font`. */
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

/** A tile's caption: its label, else its file's name when asked, escaped for magick's -annotate. */
function caption(label: string, source: string, names: boolean): string {
  return (label === '' && names ? basename(source) : label)
    .replaceAll('%', '%%')
    .replace(/^@/u, '\\@')
}

/** The magick command that writes the sheet: one tile as it is, or several in a montage. */
export function sheetCommand(paths: readonly string[], columns: number, output: string): string[] {
  const [only] = paths
  if (paths.length === 1 && only !== undefined)
    return ['magick', only, '-set', 'comment', sheetComment, `PNG24:${output}`]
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
    '-set',
    'comment',
    sheetComment,
    `PNG24:${output}`,
  ]
}

/** The comment each sheet carries, which tells one image sheet may write over from any image. */
const sheetComment = 'godot-dev image sheet'

/**
 * Stops with OUTPUT_EXISTS when the output is an image image sheet didn't write: most often a
 * glob's first image, taken as the output, which writing would lose.
 */
async function requireNewOutput(ctx: Context, given: string): Promise<void> {
  const output = writablePath(ctx.ws, given)
  if (!existsSync(output)) return
  const comment = await run(['magick', 'identify', '-format', '%c', `${output}[0]`], {
    cwd: ctx.ws.root,
    env: ctx.env,
    signal: ctx.signal,
  })
  if (comment.exitCode === 0 && comment.output.includes(sheetComment)) return
  throw new ToolError(
    'OUTPUT_EXISTS',
    `${given} exists and isn't a sheet image sheet wrote, so it won't write over it. The first path is the sheet to write (image sheet OUTPUT IMAGE...), so a glob given alone loses its first image: name a new path before the images, or delete ${given} to replace it.`,
  )
}

/** What image sheet writes, from which images, and how it lays them out. */
export type SheetInput = Readonly<{
  output: string
  images: readonly string[]
  names: boolean
  native: boolean
  columns: number
}>

async function writeTile(
  ctx: Context,
  input: SheetInput,
  argument: string,
  tile: Readonly<{ target: string; font: string | null }>,
): Promise<void> {
  const { source, label } = imageArgument(ctx, argument)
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

export async function contactSheet(ctx: Context, input: SheetInput): Promise<unknown> {
  const output = writablePath(ctx.ws, input.output)
  mkdirSync(dirname(output), { recursive: true })
  if (!ctx.job) throw new ToolError('INTERNAL_ERROR', 'Contact sheets require a job.')
  const tiles = join(ctx.job.directory, 'tiles')
  mkdirSync(tiles, { recursive: true })
  const paths: string[] = []
  const font = await sheetFont(ctx)
  for (const [index, argument] of input.images.entries()) {
    const target = join(tiles, `${String(index).padStart(4, '0')}.png`)
    await writeTile(ctx, input, argument, { target, font })
    paths.push(target)
  }
  requireSuccess(
    await run(sheetCommand(paths, input.columns, output), {
      cwd: ctx.ws.root,
      env: ctx.env,
      signal: ctx.signal,
    }),
  )
  ctx.job.artifact(output)
  return { output, images: input.images.length }
}

define({
  name: 'image sheet',
  description:
    "Shrink one screenshot to 960 px wide, or tile several into one labelled contact sheet. View the sheet instead of each full-size shot, to save context. Relative paths are taken from the checkout's root, not the shell's directory; user:// paths from the project's user data folder, where scenarios save shots given no --out. It returns once the sheet is written or has failed; a failure ends with job: ID failed: CODE.",
  schema: z
    .object({
      output: z
        .string()
        .describe(
          "Path of the PNG to write, the first positional, in this checkout or (from a worktree, as an absolute path) under the main checkout's .tmp; its folder is created. An image already there is written over only when it is a sheet image sheet wrote.",
        ),
      images: z
        .array(z.string())
        .min(1)
        .describe(
          "Images to tile, in order, in this checkout, in the project's user:// folder (a user:// path or its resolved one, such as a scenario's shots given no --out) or (from a worktree) under the main checkout's .tmp; append =LABEL to a path to caption its tile.",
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
    })
    .strict(),
  positional: ['output', 'images'],
  job: true,
  dev: true,
  handler: async (ctx, input) => {
    await requireNewOutput(ctx, input.output)
    return contactSheet(ctx, input)
  },
})
