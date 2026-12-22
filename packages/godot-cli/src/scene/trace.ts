// The scene trace command: node properties sampled every frame into a CSV, with its spikes.
import { readFileSync } from 'node:fs'

import { ToolError } from '@benfeather-skills/engine-runtime'
import { z } from 'zod'

import { define, jobOf } from '../core/operations.ts'
import { renders } from '../engine/visuals.ts'
import { outputPath, overwriteField } from '../output/output-path.ts'
import { describeSpike, readTrace, spikes, summary } from './motion.ts'
import { resolution, resolutionArgs } from './options.ts'
import {
  outcomeOf,
  requireStage,
  runStage,
  sceneFields,
  timeoutField,
  type Staged,
} from './stage.ts'

const shownSpikes = 20

/**
 * Each channel's node and property: NODE:PROP[,PROP...], the props split at commas.
 * @param given - What was given.
 * @returns Each channel's node and property.
 */
export function traceChannels(given: readonly string[]): { node: string; prop: string }[] {
  return given.flatMap((channel) => {
    const colon = channel.indexOf(':')
    if (colon <= 0 || colon === channel.length - 1)
      throw new ToolError(
        'INVALID_ARGUMENT',
        `--channel ${channel} is not NODE:PROP (such as Enemy/Body:position:y or .:global_position,rotation).`,
      )
    const node = channel.slice(0, colon)
    return channel
      .slice(colon + 1)
      .split(',')
      .map((prop) => prop.trim())
      .filter((prop) => prop !== '')
      .map((prop) => ({ node, prop }))
  })
}

/** What scene trace reports. */
export interface TraceData {
  readonly csv: string
  readonly run: string
  readonly channels: readonly string[]
  readonly spikes: number
  readonly shown: readonly string[]
}

define({
  name: 'scene trace',
  description:
    "Run a scene and sample node properties every process frame (every physics tick with physics), after every other node has processed, into a CSV: frame, time (summed delta), then a column per component. Vector2/3/4 split into x,y,z,w; Color into r,g,b,a; Quaternion and Basis become Euler degrees rx,ry,rz; Transform3D origin x,y,z plus Euler degrees; Transform2D x,y,rot. Each channel is NODE:PROP (repeatable): the node's path from the scene root, then a property, a sub-path such as position:y, or several split by commas. Gives each channel's min, max, mean and median step, and its spikes: frames whose step from the one before exceeds spike times the channel's median step (any step at all for a channel otherwise still), the first 20. That is how to judge motion (jitter, pops, teleports, snapping) by numbers rather than by stills; spikes are findings, not failures. Headless unless render says otherwise, where frames aren't paced by a display: process deltas are irregular and physics ticks bunch; fixedFps gives every frame a delta of 1/fps, and a drawn render is closest to the game's real pacing: its frame times include presenting a window kept to at most 320x180, which costs less than the full size would, while the scene still sees --resolution.",
  schema: z
    .object({
      ...sceneFields,
      channel: z
        .array(z.string())
        .min(1)
        .describe('NODE:PROP[,PROP...], such as Enemy/Body:position:y (repeatable).'),
      frames: z.coerce
        .number()
        .int()
        .min(2)
        .default(120)
        .describe('Frames to sample; default 120.'),
      physics: z
        .boolean()
        .default(false)
        .describe('Sample each physics tick instead of each frame.'),
      spike: z.coerce
        .number()
        .positive()
        .default(6)
        .describe("A spike is a step over this many times its channel's median step; default 6."),
      fixedFps: z.coerce
        .number()
        .int()
        .positive()
        .optional()
        .describe('Give every frame a delta of 1/fixedFps.'),
      render: z
        .enum(renders)
        .default('headless')
        .describe(
          "headless (the default), or drawn on a private Xvfb display: software or gpu (on macOS gpu alone, with no window). gpu takes the machine's GPU lease, waiting its turn for it; run under an extension operation, it needs that parent started with --mode gpu, or it fails GPU_NOT_INHERITED.",
        ),
      resolution,
      out: z
        .string()
        .optional()
        .describe(
          "The CSV to write, or a folder (ending in /, existing, or with no extension) to write trace.csv in; trace.csv in the job's folder unless given. From a worktree it may be under the .tmp of the main checkout or a checkout holding this one. An existing file under a .tmp/ folder is replaced; elsewhere it is refused (OUTPUT_EXISTS) unless --overwrite.",
        ),
      overwrite: overwriteField,
      timeout: timeoutField(300),
    })
    .strict(),
  positional: ['scene'],
  job: true,
  readsMarkdown: false,
  exclusive: true,
  needs: { memory: true },
  dev: true,
  handler: async (ctx, input): Promise<TraceData> => {
    const channels = traceChannels(input.channel)
    const csv = outputPath(ctx, {
      asked: input.out,
      name: 'trace.csv',
      kind: 'file',
      overwrite: input.overwrite,
    })
    const job = { mode: 'trace', channels, frames: input.frames, physics: input.physics, csv }
    const fixed = input.fixedFps === undefined ? [] : ['--fixed-fps', String(input.fixedFps)]
    const staged = await runStage(ctx, input, job, {
      render: input.render,
      timeout: input.timeout,
      allowErrors: input.allowErrors,
      extra: [...resolutionArgs(input.resolution), ...fixed],
    })
    requireStage(staged, 'SCENE_TRACE_FAILED', 'scene trace')
    jobOf(ctx).artifact(csv)
    return traceReport(staged, { path: csv, text: readFileSync(csv, 'utf8') }, input)
  },
  text: (found) => {
    return [
      `csv: ${found.csv}`,
      `run: ${found.run}`,
      `channels (${found.channels.length}):`,
      ...found.channels.map((line) => `  ${line}`),
      `spikes: ${found.spikes}${found.spikes > found.shown.length ? `, the first ${found.shown.length}` : ''}`,
      ...found.shown.map((line) => `  ${line}`),
    ].join('\n')
  },
})

/**
 * The trace report from the CSV the runner wrote: how it ran, each channel's summary and its
 * spikes, the first few described.
 */
/** What gd/stage.gd writes of a trace: each angle column's wrap, none for a run that traced none. */
const traceOutcome = z.object({
  columns: z
    .array(z.object({ name: z.string(), wrap: z.union([z.number(), z.string()]) }))
    .default([]),
})

export function traceReport(
  staged: Staged,
  csv: Readonly<{ path: string; text: string }>,
  input: Readonly<{
    frames: number
    physics: boolean
    spike: number
    fixedFps?: number | undefined
  }>,
): TraceData {
  const { columns } = outcomeOf(staged, traceOutcome, 'stage.gd')
  const wraps = Object.fromEntries(columns.map((column) => [column.name, Number(column.wrap)]))
  const { frames, channels } = readTrace(csv.text, wraps)
  const found = spikes(frames, channels, input.spike)
  const kind = input.physics ? 'physics ticks' : 'frames'
  const fixed = input.fixedFps === undefined ? '' : `, fixed fps ${input.fixedFps}`
  return {
    csv: csv.path,
    run: `${input.frames} ${kind}, ${staged.render}${fixed}; spike over ${input.spike}x the median step`,
    channels: channels.map((channel) => summary(channel)),
    spikes: found.length,
    shown: found.slice(0, shownSpikes).map((spike) => describeSpike(spike)),
  }
}
