// The scene movie command: a recording at fixed fps, with an optional strip of its frames.
import { existsSync, statSync } from 'node:fs'
import { join } from 'node:path'

import { ToolError, run } from '@benfeather-skills/engine-runtime'
import { z } from 'zod'

import { define, type Context, jobOf } from '../core/operations.ts'
import { outputPath, overwriteField } from '../output/output-path.ts'
import { recordVideo, type VideoReport } from '../scenario/video.ts'
import { displayField, drawnRender, folderRule, resolution, resolutionArgs } from './options.ts'
import {
  rendererFact,
  requireStage,
  runStage,
  sceneFields,
  timeoutField,
  type Staged,
} from './stage.ts'
import { onPath } from '../core/on-path.ts'

const stripColumns = 8
const stripTileWidth = 320
const stripMaxFrames = 240

/**
 * The strip's window in seconds, which must lie within the recording.
 * @param text - The text.
 * @param seconds - The seconds.
 * @returns The strip's window in seconds, which must lie within the recording.
 */
export function stripWindow(text: string, seconds: number): readonly [number, number] {
  const parts = text.split(':').map(Number)
  const [start, end] = parts
  if (
    parts.length !== 2 ||
    start === undefined ||
    end === undefined ||
    parts.some((part) => Number.isNaN(part))
  )
    throw new ToolError('INVALID_ARGUMENT', `--strip ${text} is not START:END in seconds.`)
  if (!(start >= 0 && start < end && end <= seconds))
    throw new ToolError('INVALID_ARGUMENT', `--strip ${text} must lie within 0:${seconds}.`)
  return [start, end]
}

/**
 * The ffmpeg filter that tiles every frame of a window, and what it holds.
 * @param window - The window.
 * @param fps - Frames per second.
 * @returns The ffmpeg filter that tiles every frame of a window, and what it holds.
 */
export function stripFilter(
  window: readonly [number, number],
  fps: number,
): { filter: string; note: string } {
  const first = Math.round(window[0] * fps)
  const count = Math.min(stripMaxFrames, Math.max(1, Math.round((window[1] - window[0]) * fps)))
  const columns = Math.min(stripColumns, count)
  const rows = Math.ceil(count / columns)
  const last = first + count - 1
  const capped = count === stripMaxFrames ? `, capped at ${stripMaxFrames}` : ''
  return {
    filter: `select='between(n\\,${first}\\,${last})',scale=${stripTileWidth}:-2,tile=${columns}x${rows}:padding=2:color=black`,
    note: `frames ${first}-${last}, ${columns} per row, ${rows} rows${capped}`,
  }
}

async function drawStrip(
  ctx: Context,
  avi: string,
  png: string,
  filter: string,
): Promise<string | null> {
  const result = await run(
    [
      'ffmpeg',
      '-y',
      '-loglevel',
      'error',
      '-i',
      avi,
      '-vf',
      filter,
      '-frames:v',
      '1',
      '-fps_mode',
      'passthrough',
      png,
    ],
    { cwd: ctx.ws.root, env: ctx.env, signal: ctx.signal },
  )
  if (result.exitCode !== 0) return `ffmpeg could not draw the strip: ${result.output.slice(-300)}`
  jobOf(ctx).artifact(png)
  return null
}

/** What scene movie reports. */
export interface MovieData {
  readonly renderer: string
  readonly frames: string
  readonly video: VideoReport
  readonly strip?: string
}

define({
  name: 'scene movie',
  description:
    "Record a scene with Godot's movie writer at fixed fps (--write-movie, --fixed-fps, --quit-after seconds*fps), so the game runs at exactly fps frames per game second however slow the drawing is, on a private display (Linux): an Xvfb, or a headless Wayland compositor with display wayland. The window it presents is small (at most 320x180) whatever the resolution, which costs less than presenting the whole picture: the scene still sees the full size, and only DisplayServer.window_get_size() gives the small one. resolution sizes the video too (the project's own size without it, as Godot picks it): the picture is framed as the project's window of that size shows it, with black bars where its stretch aspect leaves them; the AVI and strip leave the bars out. With ffmpeg on PATH the AVI becomes an H.264 mp4 with contact sheets of its frames; without it the AVI stays, and the result says so. strip START:END (seconds) also tiles every frame of that window, 8 to a row, into one PNG: the way to judge motion frame by frame (a hitch, a pop, a one-frame flash) that stills or a played video hide. It takes at most 240 frames, so keep it short. The setup script's frames are recorded too; frame 0 is the first drawn frame.",
  schema: z
    .object({
      ...sceneFields,
      seconds: z.coerce.number().positive().describe('Game seconds to record.'),
      fps: z.coerce.number().int().positive().default(30).describe('Frames a second; default 30.'),
      strip: z
        .string()
        .optional()
        .describe('START:END in seconds: also tile every frame of this window into one PNG.'),
      resolution,
      render: drawnRender,
      display: displayField,
      out: z
        .string()
        .optional()
        .describe(
          `The folder for the video (movie.mp4, its frame sheet movie.sheet.png) and strip (strip.png), created; the job's own folder unless given. ${folderRule}`,
        ),
      overwrite: overwriteField,
      timeout: timeoutField(900),
    })
    .strict(),
  positional: ['scene'],
  job: true,
  readsMarkdown: false,
  exclusive: true,
  needs: { disk: true, memory: true },
  dev: true,
  handler: async (ctx, input): Promise<MovieData> => {
    const avi = join(jobOf(ctx).directory, 'movie.avi')
    const { window, frames, extra } = movieRecording(input, avi)
    const out = outputPath(ctx, {
      asked: input.out,
      name: 'movie',
      kind: 'folder',
      overwrite: input.overwrite,
    })
    const staged = await runStage(
      ctx,
      input,
      { mode: 'movie', size: input.resolution },
      {
        runner: 'movie.gd',
        render: input.render,
        display: input.display,
        timeout: input.timeout,
        allowErrors: input.allowErrors,
        extra,
      },
    )
    requireStage(staged, 'SCENE_MOVIE_FAILED', 'scene movie')
    requireAvi(avi, staged)
    const strip = await movieStrip(ctx, {
      avi,
      png: join(out, 'strip.png'),
      window,
      fps: input.fps,
    })
    const video = await recordVideo(
      ctx,
      { role: 'movie', fps: input.fps, file: avi },
      {
        directory: jobOf(ctx).directory,
        output: join(out, 'movie.mp4'),
        rate: 2,
        size: input.resolution,
      },
    )
    return movieData(staged, { frames, fps: input.fps, video, strip })
  },
})

/**
 * What a recording takes: the strip window (checked before Godot starts), the frames to record and
 * the engine arguments that record them into avi.
 * @param input - The input.
 * @param avi - The AVI file.
 * @returns What a recording takes.
 */
export function movieRecording(
  input: Readonly<{
    seconds: number
    fps: number
    strip?: string | undefined
    resolution?: string | undefined
  }>,
  avi: string,
): { window: readonly [number, number] | undefined; frames: number; extra: string[] } {
  const window = input.strip === undefined ? undefined : stripWindow(input.strip, input.seconds)
  const frames = Math.max(1, Math.round(input.seconds * input.fps))
  const extra = [
    ...resolutionArgs(input.resolution),
    '--write-movie',
    avi,
    '--fixed-fps',
    String(input.fps),
    '--quit-after',
    String(frames),
  ]
  return { window, frames, extra }
}

/**
 * Fails with SCENE_MOVIE_FAILED, naming the run's log, when the movie writer left no AVI.
 * @param avi - The AVI file.
 * @param staged - The staged tree.
 */
export function requireAvi(avi: string, staged: Staged): void {
  if (existsSync(avi) && statSync(avi).size > 0) return
  throw new ToolError(
    'SCENE_MOVIE_FAILED',
    `The movie writer wrote no AVI. Its log: ${staged.result.log ?? 'none'}.`,
  )
}

/**
 * The movie report; fails with SCENE_MOVIE_FAILED when the video could not be made.
 * @param staged - The staged tree.
 * @param made - The made.
 * @returns The movie report.
 */
export function movieData(
  staged: Staged,
  made: Readonly<{ frames: number; fps: number; video: VideoReport; strip: string | undefined }>,
): MovieData {
  const { video, strip } = made
  if (video.error !== undefined) throw new ToolError('SCENE_MOVIE_FAILED', video.error, video)
  return {
    renderer: rendererFact(staged),
    frames: `${made.frames} at ${made.fps} fps`,
    video,
    ...(strip === undefined ? {} : { strip }),
  }
}

/**
 * The strip's line: its PNG and what it holds, or why there is none; undefined when not asked.
 * @param ctx - The operation's context.
 * @param options - Its options.
 * @param options.avi - The AVI file.
 * @param options.png - The PNG file.
 * @param options.window - The window.
 * @param options.fps - Frames per second.
 * @returns The strip's line.
 */
export async function movieStrip(
  ctx: Context,
  {
    avi,
    png,
    window,
    fps,
  }: Readonly<{
    avi: string
    png: string
    window: readonly [number, number] | undefined
    fps: number
  }>,
): Promise<string | undefined> {
  if (window === undefined) return undefined
  if (onPath('ffmpeg', ctx.env) === null) return 'none: ffmpeg is not on the PATH'
  const { filter, note } = stripFilter(window, fps)
  const failed = await drawStrip(ctx, avi, png, filter)
  if (failed !== null) throw new ToolError('SCENE_MOVIE_FAILED', failed)
  return `${png}  (${note})`
}
