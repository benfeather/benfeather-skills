// A bench file: a path file of scene walk's (its scene, hook, lens, states and segments), with the
// warm-up each segment gets and the targets its numbers are held to. scene bench reads it.
import { ToolError } from '@benfeather-skills/engine-runtime'
import { z } from 'zod'

import { frameForward, pathFile, walkFrames } from '../scene/walk-path.ts'
import { metrics } from './measure.ts'

/** Camera poses worked out a second; the runner moves between them in real time. */
export const poseRate = 60

/** The most each metric named may be. */
export const targets = z
  .partialRecord(z.enum(metrics), z.number().nonnegative())
  .describe('The most a metric may be in every segment, such as { "mean_ms": 16.7, "errors": 0 }.')

/** The targets a bench file names. */
export type Targets = Readonly<z.infer<typeof targets>>

/** What a bench file holds. */
export const benchFile = z
  .strictObject({
    ...pathFile.shape,
    warmup: z
      .number()
      .nonnegative()
      .default(1)
      .describe(
        "Seconds held at a segment's first pose, once its picture settles, before it is timed; default 1.",
      ),
    targets: targets.default({}),
  })
  .refine((file) => new Set(file.segments.map((each) => each.name)).size === file.segments.length, {
    message: 'each segment needs a name of its own',
  })

/** A bench file once read. */
export type BenchFile = z.infer<typeof benchFile>

/** A segment under a state: what one row of a report measures. */
export type Clip = Readonly<{
  name: string
  state: number
  poses: readonly Readonly<{ p: readonly number[]; f: readonly number[] }>[]
}>

/**
 * Every segment under every state, in scene walk's order, with its camera poses.
 * @param file - The bench file.
 * @returns The clips.
 * @throws ToolError INVALID_ARGUMENT for a segment that lasts no time.
 */
export function clipsOf(file: Pick<BenchFile, 'segments' | 'states'>): Clip[] {
  return (file.states ?? [null]).flatMap((given, state) =>
    file.segments.map((segment) => {
      const poses = walkFrames({ segments: [segment] }, poseRate).map((frame) => ({
        p: frame.at,
        f: frameForward(frame),
      }))
      if (poses.length < 2)
        throw new ToolError(
          'INVALID_ARGUMENT',
          `Segment ${segment.name} lasts no time: give its one key a hold or a spin, or give it a second key.`,
        )
      return {
        name: given === null ? segment.name : `${given.name}/${segment.name}`,
        state,
        poses,
      }
    }),
  )
}
