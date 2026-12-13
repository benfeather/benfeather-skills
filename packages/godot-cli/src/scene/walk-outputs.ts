// What scene walk leaves for its reader: contact sheets of the sampled frames, a sheet of each
// flag's peak frame, the frames as an MP4, and the per-frame manifest and the flags report.
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { run } from '@benfeather-skills/engine-runtime'

import { onPath } from '../core/on-path.ts'
import { jobOf, type Context } from '../core/operations.ts'
import { contactSheet } from '../engine/visuals.ts'
import type { Flag } from './walk-report.ts'
import type { WalkFrame } from './walk-path.ts'

/** Frames a contact sheet holds: 4 by 4. */
export const sheetFrames = 16

/**
 * A frame's PNG in the frames folder.
 * @param dir - The frames folder.
 * @param index - The frame.
 * @returns Its path.
 */
export const framePng = (dir: string, index: number): string =>
  join(dir, `${String(index).padStart(5, '0')}.png`)

/**
 * A frame's caption: its number, time, place and yaw and pitch, and the flags on it.
 * @param frame - The frame.
 * @param kinds - The kinds of the flags it falls within.
 * @returns The caption.
 */
export function frameCaption(frame: WalkFrame, kinds: readonly string[]): string {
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

/**
 * Tiles the sampled frames, captioned, sheetFrames to a sheet, into sheet-NN.png in `out`; and
 * each flag's peak frame (the first sheetFrames flags) into flagged.png.
 * @param ctx - The operation's context.
 * @param walk - The frames, which are sampled, the flags, the frames folder and the output folder.
 * @returns The sheets' paths, and the flagged sheet's when there are flags.
 */
export async function walkSheets(
  ctx: Context,
  walk: Readonly<{
    frames: readonly WalkFrame[]
    sampled: readonly number[]
    flags: readonly Flag[]
    dir: string
    out: string
  }>,
): Promise<{ sheets: string[]; flagged: string | undefined }> {
  const tile = (index: number, kinds: readonly string[]) => {
    const frame = walk.frames[index]
    return frame === undefined ? [] : [`${framePng(walk.dir, index)}=${frameCaption(frame, kinds)}`]
  }
  const sheets: string[] = []
  for (let first = 0; first < walk.sampled.length; first += sheetFrames) {
    const images = walk.sampled
      .slice(first, first + sheetFrames)
      .flatMap((index) => tile(index, kindsAt(walk.flags, index)))
    const name = `sheet-${String(sheets.length + 1).padStart(2, '0')}.png`
    // oxlint-disable-next-line eslint/no-await-in-loop -- one ImageMagick run at a time
    const { output } = await contactSheet(ctx, sheetOf(join(walk.out, name), images))
    sheets.push(output)
  }
  const peaks = walk.flags.slice(0, sheetFrames).flatMap((flag) => tile(flag.peak, [flag.kind]))
  if (peaks.length === 0) return { sheets, flagged: undefined }
  const { output } = await contactSheet(ctx, sheetOf(join(walk.out, 'flagged.png'), peaks))
  return { sheets, flagged: output }
}

const sheetOf = (out: string, images: readonly string[]) => ({
  out,
  overwrite: true,
  images,
  names: false,
  native: false,
  columns: 4,
})

/**
 * Encodes the frames folder's PNGs as an H.264 MP4 at fps, when ffmpeg is on the PATH.
 * @param ctx - The operation's context.
 * @param video - The frames folder, the fps and the MP4 to write.
 * @returns The MP4's path, or why there is none.
 */
export async function walkVideo(
  ctx: Context,
  video: Readonly<{ dir: string; fps: number; output: string }>,
): Promise<string> {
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
      join(video.dir, '%05d.png'),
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
  if (result.exitCode !== 0) return `none: ffmpeg failed: ${result.output.slice(-300)}`
  jobOf(ctx).artifact(video.output)
  return video.output
}

/**
 * Writes the manifest (every frame: time, state, segment, pose, whether sampled, its PNG) and the
 * report (the thresholds, the runs, each kind's count and the flags) as JSON in `out`.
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
    dir: string
    report: Readonly<Record<string, unknown>>
  }>,
): { manifest: string; report: string } {
  const sampled = new Set(walk.sampled)
  const manifest = join(out, 'manifest.json')
  const frames = walk.frames.map((frame) => ({
    frame: frame.index,
    time: frame.time,
    state: walk.states[frame.state] ?? '',
    segment: frame.segment,
    at: frame.at,
    yaw: frame.yaw,
    pitch: frame.pitch,
    cut: frame.cut,
    sampled: sampled.has(frame.index),
    png: framePng(walk.dir, frame.index),
  }))
  writeFileSync(manifest, `${JSON.stringify({ frames }, null, 1)}\n`)
  const report = join(out, 'report.json')
  writeFileSync(report, `${JSON.stringify(walk.report, null, 2)}\n`)
  return { manifest, report }
}
