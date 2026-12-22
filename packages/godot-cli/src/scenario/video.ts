// A scenario run's video: one copy recorded by Godot's movie writer, encoded by ffmpeg, and laid
// out as frame sheets for an agent, who can't watch it.

import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
} from 'node:fs'
import { basename, dirname, extname, join } from 'node:path'

import { run, ToolError } from '@benfeather-skills/engine-runtime'

import { present } from '../core/narrow.ts'
import { type Context, jobOf } from '../core/operations.ts'
import { contactSheet } from '../engine/visuals.ts'
import { outputPath } from '../output/output-path.ts'
import { runStem } from './plan.ts'
import { onPath } from '../core/on-path.ts'

/** The copy a run records: its role, the frames a second it is stepped and recorded at, its AVI. */
export interface VideoWork {
  readonly role: string
  readonly fps: number
  readonly file: string
}

/** A moment the recorded copy's driver marked, in seconds of video. */
export interface Mark {
  readonly at: number
  readonly label: string
}

/** What a recording left: its file, how long and big it is, its sheets and marks, or why not. */
export interface VideoReport {
  readonly copy: string
  readonly path?: string
  /** Seconds. */
  readonly duration?: number
  /** Bytes. */
  readonly size?: number
  readonly sheets?: readonly string[]
  readonly marks: readonly Mark[]
  readonly note?: string
  readonly error?: string
}

/** A run's --video options, as a recording reads them. */
export interface VideoInput {
  readonly video?: string | undefined
  readonly videoCopy?: string | undefined
  readonly videoFps?: number | undefined
  readonly sheetRate?: number | undefined
}

/** The line a driver's mark() logs: `Scenario: mark at frame N: label`. */
const markLine = /^Scenario: mark at frame (\d+): (.*)$/gmu
/** How many frames one sheet tiles, in rows of sheetColumns. */
const sheetTiles = 24
const sheetColumns = 4

/**
 * The .mp4 a run of `scenario` records to (outputPath): --video itself when it ends .mp4, else
 * <scenario>.mp4 in the folder it names. A path with another extension is refused, as most likely a
 * mistyped file.
 *
 * @param ctx - The operation's context.
 * @param input - --video, and the run's --overwrite: true once its start has checked the path.
 * @param scenario - The scenario.
 * @returns The .mp4 a run of `scenario` records to.
 * @throws ToolError INVALID_ARGUMENT for another extension, and outputPath's refusals.
 */
export function videoOutput(
  ctx: Pick<Context, 'ws' | 'job'>,
  input: Readonly<{ video: string; overwrite: boolean }>,
  scenario: string,
): string {
  const { video } = input
  const name = `${runStem(scenario)}.mp4`
  if (extname(video) !== '' && !video.endsWith('.mp4'))
    throw new ToolError(
      'INVALID_ARGUMENT',
      `--video expects an .mp4 file path, or a folder to write ${name} in, not ${video}: give one of those.`,
    )
  return outputPath(ctx, { asked: video, name, kind: 'file', overwrite: input.overwrite })
}

/**
 * The copy a run records: --video-copy, else the host.
 * @param input - The input.
 * @returns The copy a run records.
 */
const videoCopy = (input: VideoInput) => input.videoCopy ?? 'host'

/**
 * The run's recording: its copy, at the run's fps, else the recipe's, else 30.
 * @param input - The input.
 * @param fixedFps - The fixed fps.
 * @param directory - The directory.
 * @returns The run's recording.
 */
export function videoWork(
  input: VideoInput,
  fixedFps: number | undefined,
  directory: string,
): VideoWork {
  const role = videoCopy(input)
  return { role, fps: input.videoFps ?? fixedFps ?? 30, file: join(directory, `${role}.avi`) }
}

/**
 * How one copy's frames are stepped: the recorded copy writes its movie at the video's fps, any
 * other at the recipe's fixedFps, if it has one.
 * @param video - The video.
 * @param role - The role.
 * @param fixedFps - The fixed fps.
 * @returns How one copy's frames are stepped.
 */
export function copyFrames(
  video: VideoWork | undefined,
  role: string,
  fixedFps: number | undefined,
): string[] {
  if (video?.role === role) return ['--write-movie', video.file, '--fixed-fps', String(video.fps)]
  return fixedFps === undefined ? [] : ['--fixed-fps', String(fixedFps)]
}

/**
 * Each mark in a recorded copy's log, at its frame's time in a video of fps frames a second.
 * @param log - The log file.
 * @param fps - Frames per second.
 * @returns Each mark in a recorded copy's log, at its frame's time in a video of fps frames a
 *   second.
 */
export function videoMarks(log: string, fps: number): Mark[] {
  return [...log.matchAll(markLine)].map((match) => ({
    at: Math.round((Number(match[1]) / fps) * 1000) / 1000,
    label: present(match[2], 'a label').trim(),
  }))
}

/**
 * The moments a sheet shows, in order: one each 1/rate s from 0, labelled by time, and each mark.
 * @param seconds - How long the video runs, in seconds.
 * @param rate - The rate.
 * @param marks - The marks.
 * @returns The moments a sheet shows, in order.
 */
export function sheetMoments(seconds: number, rate: number, marks: readonly Mark[]): Mark[] {
  const steady = Array.from({ length: Math.ceil(seconds * rate) }, (_, i) => ({
    at: i / rate,
    label: `${(i / rate).toFixed(1)} s`,
  }))
  const marked = marks.map((mark) => ({
    at: mark.at,
    label: `${mark.at.toFixed(2)} s ${mark.label}`,
  }))
  return [...steady, ...marked].toSorted((a, b) => a.at - b.at)
}

/**
 * Runs ffmpeg quietly; returns its last lines on a failure, else ''.
 * @param ctx - The operation's context.
 * @param args - The arguments.
 * @param directory - The directory.
 * @returns The text.
 */
async function ffmpeg(ctx: Context, args: readonly string[], directory: string): Promise<string> {
  const result = await run(['ffmpeg', '-v', 'error', '-y', ...args], {
    cwd: directory,
    env: ctx.env,
    signal: ctx.signal,
  })
  if (result.exitCode === 0) return ''
  return result.output.trim().split('\n').slice(-3).join(' ') || `exit ${result.exitCode}`
}

/**
 * A video's length in seconds, by ffprobe.
 * @param ctx - The operation's context.
 * @param path - The path.
 * @returns A video's length in seconds, by ffprobe.
 */
async function duration(ctx: Context, path: string): Promise<number> {
  const result = await run(
    ['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', path],
    { cwd: ctx.ws.root, env: ctx.env, signal: ctx.signal },
  )
  const seconds = Number(result.output)
  return Number.isFinite(seconds) ? Math.round(seconds * 100) / 100 : 0
}

/**
 * Godot's AVI as an H.264 mp4 at output, for any player; returns why not, else ''.
 * @param ctx - The operation's context.
 * @param avi - The AVI file.
 * @param options - As recordVideo's.
 * @param options.directory - The directory.
 * @param options.output - The output.
 * @param options.size - The WIDTHxHEIGHT black bars fill the picture out to, if any.
 * @returns Godot's AVI as an H.264 mp4 at output, for any player.
 */
function encode(
  ctx: Context,
  avi: string,
  {
    directory,
    output,
    size,
  }: Readonly<{ directory: string; output: string; size?: string | undefined }>,
): Promise<string> {
  // Even sides, as yuv420p needs; CRF 23 keeps a 15 s clip near a megabyte.
  const video = ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p']
  const bars = size === undefined ? '' : `pad=${size.replace('x', ':')}:(ow-iw)/2:(oh-ih)/2,`
  const scale = ['-vf', `${bars}scale=trunc(iw/2)*2:trunc(ih/2)*2`]
  const audio = ['-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart']
  return ffmpeg(ctx, ['-i', avi, ...scale, ...video, ...audio, output], directory)
}

/**
 * Removes pages from a previous recording that this one did not replace.
 * @param stem - The stem.
 * @param sheets - The sheets.
 */
function removeStaleSheets(stem: string, sheets: readonly string[]): void {
  const directory = dirname(stem)
  const prefix = basename(stem)
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.startsWith(prefix)) continue
    const suffix = entry.name.slice(prefix.length)
    if (suffix !== '.png' && !/^-[1-9]\d*\.png$/u.test(suffix)) continue
    const path = join(directory, entry.name)
    if (!sheets.includes(path)) rmSync(path, { force: true })
  }
}

/**
 * The sheets of a video's moments, beside it: name.sheet.png, or name.sheet-N.png past one page.
 * @param ctx - The operation's context.
 * @param video - The video.
 * @param directory - The directory.
 * @param moments - The moments.
 * @returns The sheets of a video's moments, beside it.
 */
async function frameSheets(
  ctx: Context,
  video: string,
  directory: string,
  moments: readonly Mark[],
): Promise<string[]> {
  const frames = join(directory, 'frames')
  mkdirSync(frames, { recursive: true })
  const images: string[] = []
  for (const [i, moment] of moments.entries()) {
    const frame = join(frames, `${String(i).padStart(4, '0')}.png`)
    // ffmpeg starts at the first frame from -ss: a millisecond early, so rounding up can't skip one.
    const from = String(Math.max(0, moment.at - 0.001))
    // oxlint-disable-next-line eslint/no-await-in-loop -- one image process at a time
    await ffmpeg(ctx, ['-ss', from, '-i', video, '-frames:v', '1', frame], directory)
    if (existsSync(frame)) images.push(`${frame}=${moment.label}`)
  }
  const pages = Math.ceil(images.length / sheetTiles)
  const stem = video.replace(/\.mp4$/u, '.sheet')
  const sheets: string[] = []
  for (let page = 0; page < pages; page++) {
    const output = pages === 1 ? `${stem}.png` : `${stem}-${page + 1}.png`
    const tiles = images.slice(page * sheetTiles, (page + 1) * sheetTiles)
    // A video's sheets are part of its output, checked with it.
    // oxlint-disable-next-line eslint/no-await-in-loop -- one image process at a time
    await contactSheet(ctx, {
      out: output,
      overwrite: true,
      images: tiles,
      names: false,
      native: false,
      columns: sheetColumns,
    })
    sheets.push(output)
  }
  removeStaleSheets(stem, sheets)
  return sheets
}

/**
 * Encodes the recorded copy's AVI to output, an H.264 mp4, deletes the AVI and draws its sheets of
 * rate frames a second and each mark; without ffmpeg, keeps the AVI beside output instead. Every
 * file it leaves is an artifact of the job.
 * @param ctx - The operation's context.
 * @param video - The video.
 * @param options - Its options.
 * @param options.directory - The directory.
 * @param options.output - The output.
 * @param options.rate - The rate.
 * @param options.size - The WIDTHxHEIGHT black bars fill the mp4's picture out to; the AVI's own
 * unless given.
 * @returns The video report.
 */
export async function recordVideo(
  ctx: Context,
  video: VideoWork,
  {
    directory,
    output,
    rate,
    size,
  }: Readonly<{
    directory: string
    output: string
    rate: number
    size?: string | undefined
  }>,
): Promise<VideoReport> {
  const log = join(directory, `${video.role}.log`)
  const marks = existsSync(log) ? videoMarks(readFileSync(log, 'utf8'), video.fps) : []
  const copy = video.role
  if (!existsSync(video.file))
    return { copy, marks, error: `the ${copy} wrote no video: see ${log}` }
  mkdirSync(dirname(output), { recursive: true })
  if (onPath('ffmpeg', ctx.env) === null) {
    const kept = output.replace(/\.mp4$/u, '.avi')
    copyFileSync(video.file, kept)
    rmSync(video.file)
    jobOf(ctx).artifact(kept)
    const note = "ffmpeg is not on the PATH: Godot's MJPEG AVI is kept as it is, with no sheet"
    return { copy, path: kept, size: statSync(kept).size, marks, note }
  }
  const failed = await encode(ctx, video.file, { directory, output, size })
  if (failed !== '')
    return { copy, marks, error: `ffmpeg could not encode ${video.file}, kept: ${failed}` }
  rmSync(video.file)
  jobOf(ctx).artifact(output)
  const seconds = await duration(ctx, output)
  const sheets = await frameSheets(ctx, output, directory, sheetMoments(seconds, rate, marks))
  return { copy, path: output, duration: seconds, size: statSync(output).size, sheets, marks }
}

/**
 * A run's recording, as its report adds it: none without --video, else what it left, and a failed
 * run when it left no video.
 * @param ctx - The operation's context.
 * @param input - The input.
 * @param work - The work.
 * @returns A run's recording, as its report adds it.
 */
export async function runVideo(
  ctx: Context,
  input: VideoInput,
  work: Readonly<{ video?: VideoWork | undefined; directory: string; scenario: string }>,
): Promise<{ video?: VideoReport; ok?: false }> {
  if (work.video === undefined || input.video === undefined) return {}
  // The run's start checked the path (refuseVideo), so the recording replaces whatever is there now.
  const output = videoOutput(ctx, { video: input.video, overwrite: true }, work.scenario)
  const video = await recordVideo(ctx, work.video, {
    directory: work.directory,
    output,
    rate: input.sheetRate ?? 2,
  })
  return video.error === undefined ? { video } : { video, ok: false }
}
