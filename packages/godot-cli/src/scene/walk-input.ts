// scene walk's input: its flags, the path file narrowed to the segments and states asked for, and
// the walk's frames and samples worked out from it.
import { ToolError } from '@benfeather-skills/engine-runtime'
import { z } from 'zod'

import type { Context } from '../core/operations.ts'
import { overwriteField } from '../output/output-path.ts'
import { frameSize, readCaptureFile } from './capture-file.ts'
import { displayField, drawnRender, folderRule, resolution } from './options.ts'
import { timeoutField } from './stage.ts'
import { pathFile, walkFrames, type PathFile, type WalkFrame } from './walk-path.ts'
import { sampleFrames } from './walk-sampling.ts'

/** The most frames one walk draws. */
const maxFrames = 20_000

/** scene walk's input. */
export const walkSchema = z
  .object({
    scene: z.string().optional().describe("The scene; the path file's scene unless given."),
    path: z.string().describe('The path file: res://, or its path in the project.'),
    setup: z.string().optional().describe("The setup hook; overrides the path file's setup."),
    segment: z.array(z.string()).default([]).describe('Walk only this segment (repeatable).'),
    state: z.array(z.string()).default([]).describe('Walk only under this state (repeatable).'),
    fps: z.coerce
      .number()
      .int()
      .positive()
      .default(30)
      .describe('Frames a game second; default 30.'),
    every: z.coerce.number().int().positive().optional().describe('Sample every Nth frame.'),
    strideM: z.coerce
      .number()
      .positive()
      .optional()
      .describe('Sample a frame each X metres moved, or 30 degrees turned; default 2.'),
    repeat: z
      .boolean()
      .default(true)
      .describe(
        'Draw the walk a second time and diff the runs for flicker; --repeat=false skips it.',
      ),
    tune: z.array(z.string()).default([]).describe('A detector threshold, KEY=VALUE (repeatable).'),
    resolution: resolution
      .default('1280x720')
      .describe("The frames' size, each side a multiple of 4; default 1280x720."),
    render: drawnRender,
    display: displayField,
    out: z
      .string()
      .optional()
      .describe(
        `The folder for the walk, created; the job's own folder unless given. ${folderRule}`,
      ),
    overwrite: overwriteField,
    allowErrors: z
      .boolean()
      .default(false)
      .describe('Pass even though Godot logs errors; a logged error fails the run unless given.'),
    timeout: timeoutField(1800),
  })
  .strict()

/** scene walk's input, parsed. */
export type WalkInput = z.output<typeof walkSchema>

/**
 * A walk worked out: the narrowed path file, its frames, the sampled ones' indices, its states'
 * names and the frame size.
 */
export type WalkPlan = Readonly<{
  file: PathFile
  frames: WalkFrame[]
  sampled: number[]
  states: string[]
  size: readonly [number, number]
}>

const pick = <T extends { name: string }>(
  all: readonly T[],
  names: readonly string[],
  what: string,
): T[] => {
  const missing = names.filter((name) => !all.some((each) => each.name === name))
  if (missing.length > 0)
    throw new ToolError('INVALID_ARGUMENT', `No ${what} named ${missing.join(', ')}.`)
  return names.length === 0 ? [...all] : all.filter((each) => names.includes(each.name))
}

/**
 * The path file with only the segments and states asked for.
 *
 * @param file - The path file.
 * @param input - The segment and state names asked for; none keeps all.
 * @returns The file, narrowed.
 * @throws ToolError INVALID_ARGUMENT naming a segment or state the file lacks.
 */
export function narrowPath(
  file: PathFile,
  input: Readonly<{ segment: readonly string[]; state: readonly string[] }>,
): PathFile {
  return {
    ...file,
    segments: pick(file.segments, input.segment, 'segment'),
    ...(file.states === undefined ? {} : { states: pick(file.states, input.state, 'state') }),
  }
}

/**
 * Reads the path file, narrowed as asked, and works out the walk's frames and samples.
 *
 * @param ctx - The operation's context.
 * @param input - The walk's input.
 * @returns The plan.
 * @throws ToolError INVALID_ARGUMENT for a bad path file, both samplings at once, a resolution not
 *   a multiple of 4, or a walk over maxFrames.
 */
export function planWalk(ctx: Context, input: WalkInput): WalkPlan {
  const file = narrowPath(readCaptureFile(ctx, input.path, pathFile), input)
  if (input.every !== undefined && input.strideM !== undefined)
    throw new ToolError('INVALID_ARGUMENT', 'Give --every or --stride-m, not both.')
  const frames = walkFrames(file, input.fps)
  if (frames.length > maxFrames)
    throw new ToolError(
      'INVALID_ARGUMENT',
      `The walk is ${frames.length} frames at ${input.fps} fps; the most is ${maxFrames}. Lower --fps, or walk fewer segments.`,
    )
  const sampling =
    input.every === undefined ? { stride: input.strideM ?? 2 } : { every: input.every }
  const states = (file.states ?? [{ name: 'default' }]).map((each) => each.name)
  const size = frameSize(input.resolution, 4)
  return { file, frames, sampled: sampleFrames(frames, sampling), states, size }
}
