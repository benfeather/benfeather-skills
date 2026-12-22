// What scene walk leaves for its reader: contact sheets of the sampled frames and of every flag,
// the frames as an MP4, and the per-frame manifest and the flags report.
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { run } from '@benfeather-skills/engine-runtime'

import { valueAt } from '../core/narrow.ts'
import { onPath } from '../core/on-path.ts'
import { jobOf, type Context } from '../core/operations.ts'
import { contactSheet } from '../engine/visuals.ts'
import { flagImages, framePath } from './walk-frames.ts'
import type { Flag } from './walk-report.ts'
import type { WalkFrame } from './walk-path.ts'

/** Frames a contact sheet holds: 4 by 4. */
const sheetFrames = 16

/**
 * A frame's caption: its number, time, place and yaw and pitch, and the flags on it.
 * @param frame - The frame.
 * @param kinds - The kinds of the flags it falls within.
 * @returns The caption.
 */
function frameCaption(frame: WalkFrame, kinds: readonly string[]): string {
  const place = frame.at.map((value) => value.toFixed(1)).join(',')
  const flagged = kinds.length === 0 ? '' : ` !${kinds.join(',')}`
  return `#${frame.index} ${frame.time.toFixed(1)}s (${place}) y${frame.yaw.toFixed(0)} p${frame.pitch.toFixed(0)}${flagged}`
}

/**
 * The kinds of the flags spanning a frame.
 * @param flags - The flags.
 * @param index - The frame.
 * @returns Their kinds.
 */
const kindsAt = (flags: readonly Flag[], index: number): string[] => [
  ...new Set(
    flags.filter((flag) => flag.first <= index && index <= flag.last).map((flag) => flag.kind),
  ),
]

/** What the sheets show: the walk's frames, which are sampled, its states' names, its flags, the
 * folder of kept frames and the output folder. */
export type Shown = Readonly<{
  frames: readonly WalkFrame[]
  sampled: readonly number[]
  states: readonly string[]
  flags: readonly Flag[]
  kept: string
  out: string
}>

/**
 * A flag's tiles: its images, the peak's captioned with the flag's number, kind, pose, region,
 * state and segment, and those beside it with its number and what they are.
 * @param walk - What the sheets show.
 * @param index - The flag's index.
 * @returns The tiles, as contactSheet takes them.
 */
function flagTiles(walk: Shown, index: number): string[] {
  const flag = valueAt(walk.flags, index)
  const place = flag.at.map((value) => value.toFixed(1)).join(',')
  const name = `${index + 1}/${walk.flags.length} ${flag.kind}`
  return flagImages(walk.kept, flag).map(({ path, what, frame }) =>
    what === ''
      ? `${path}=${name} #${frame} ${flag.time.toFixed(1)}s
 (${place}) y${flag.yaw.toFixed(0)} p${flag.pitch.toFixed(0)}
 ${flag.region} ${valueAt(walk.states, flag.state)}/${flag.segment}`
      : `${path}=${name} ${what} #${frame}`,
  )
}

/**
 * Splits groups of tiles into pages of at most `size`, in order, a group whole on one page.
 * @param groups - The groups, each of `size` tiles at most.
 * @param size - Tiles a page holds.
 * @returns Each page, as the indices of its groups.
 */
export function pageGroups(groups: readonly (readonly unknown[])[], size: number): number[][] {
  const pages: number[][] = []
  let used = size
  for (const [index, group] of groups.entries()) {
    if (used + group.length > size) {
      pages.push([])
      used = 0
    }
    pages.at(-1)?.push(index)
    used += group.length
  }
  return pages
}

/** The sheets' paths, the flagged sheets', and the flagged sheet each flag is on. */
export type WalkSheets = Readonly<{ sheets: string[]; flagged: string[]; sheetOf: string[] }>

/**
 * Tiles the sampled frames, captioned, sheetFrames to a sheet, into sheet-NN.png in `out`; and
 * every flag's images likewise into flagged-NN.png.
 * @param ctx - The operation's context.
 * @param walk - What the sheets show.
 * @returns Where they are.
 */
async function walkSheets(ctx: Context, walk: Shown): Promise<WalkSheets> {
  const draw = async (name: string, pages: readonly (readonly string[])[]) => {
    const drawn: string[] = []
    for (const [page, images] of pages.entries()) {
      const out = join(walk.out, `${name}-${String(page + 1).padStart(2, '0')}.png`)
      // oxlint-disable-next-line eslint/no-await-in-loop -- one ImageMagick run at a time
      drawn.push((await contactSheet(ctx, sheetOf(out, images))).output)
    }
    return drawn
  }
  const samples = walk.sampled.map(
    (index) =>
      `${framePath(walk.kept, index)}=${frameCaption(valueAt(walk.frames, index), kindsAt(walk.flags, index))}`,
  )
  const tiles = walk.flags.map((_, index) => flagTiles(walk, index))
  const [samplePages, flagPages] = [
    pageGroups(
      samples.map((tile) => [tile]),
      sheetFrames,
    ),
    pageGroups(tiles, sheetFrames),
  ]
  const sheets = await draw(
    'sheet',
    samplePages.map((page) => page.map((index) => valueAt(samples, index))),
  )
  const flagged = await draw(
    'flagged',
    flagPages.map((page) => page.flatMap((index) => valueAt(tiles, index))),
  )
  return {
    sheets,
    flagged,
    sheetOf: flagPages.flatMap((page, at) => page.map(() => valueAt(flagged, at))),
  }
}

const sheetOf = (out: string, images: readonly string[]) => ({
  out,
  overwrite: true,
  images,
  names: false,
  native: false,
  columns: 4,
})

/** A folder of frames, their fps and the MP4 to write of them. */
export type WalkVideo = Readonly<{ dir: string; fps: number; output: string }>

/**
 * Encodes a folder's frames as an H.264 MP4 at fps, when ffmpeg is on the PATH.
 * @param ctx - The operation's context.
 * @param video - The frames and the MP4.
 * @returns Why there is no MP4, or null once there is.
 */
async function walkVideo(ctx: Context, video: WalkVideo): Promise<string | null> {
  if (onPath('ffmpeg', ctx.env) === null) return 'none: ffmpeg is not on the PATH'
  const result = await run(
    [
      'ffmpeg',
      '-y',
      '-loglevel',
      'error',
      '-framerate',
      String(video.fps),
      '-i',
      join(video.dir, '%05d.jpg'),
      // JPEG's range is full; players expect a video's to be limited.
      '-vf',
      'scale=out_range=tv',
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      '-crf',
      '20',
      video.output,
    ],
    { cwd: ctx.ws.root, env: ctx.env, signal: ctx.signal },
  )
  return result.exitCode === 0 ? null : `none: ffmpeg failed: ${result.output.slice(-300)}`
}

/**
 * Draws a walk's sheets and encodes its video, side by side, as neither reads the other. The job
 * lists the video after the sheets, whichever is done first.
 * @param ctx - The operation's context.
 * @param walk - What the sheets show.
 * @param video - The frames and the MP4.
 * @returns Where the sheets are, and the MP4's path or why there is none.
 */
export async function walkPictures(
  ctx: Context,
  walk: Shown,
  video: WalkVideo,
): Promise<WalkSheets & Readonly<{ video: string }>> {
  const [sheets, missing] = await Promise.all([walkSheets(ctx, walk), walkVideo(ctx, video)])
  if (missing === null) jobOf(ctx).artifact(video.output)
  return { ...sheets, video: missing ?? video.output }
}

/**
 * Writes the manifest (every frame: time, state, segment, pose, whether sampled, its image or null
 * when not kept) and the report (the thresholds, the runs, each kind's count and the flags) as JSON
 * in `out`.
 * @param out - The output folder.
 * @param walk - What they hold.
 * @returns Their paths.
 */
export function writeWalkFiles(
  out: string,
  walk: Readonly<{
    frames: readonly WalkFrame[]
    sampled: readonly number[]
    states: readonly string[]
    images: ReadonlyMap<number, string>
    report: Readonly<Record<string, unknown>>
  }>,
): { manifest: string; report: string } {
  const sampled = new Set(walk.sampled)
  const manifest = join(out, 'manifest.json')
  const frames = walk.frames.map((frame) => ({
    frame: frame.index,
    time: frame.time,
    state: valueAt(walk.states, frame.state),
    segment: frame.segment,
    at: frame.at,
    yaw: frame.yaw,
    pitch: frame.pitch,
    cut: frame.cut,
    sampled: sampled.has(frame.index),
    image: walk.images.get(frame.index) ?? null,
  }))
  writeFileSync(manifest, `${JSON.stringify({ frames }, null, 1)}\n`)
  const report = join(out, 'report.json')
  writeFileSync(report, `${JSON.stringify(walk.report, null, 2)}\n`)
  return { manifest, report }
}
