// scene walk's drawing: the runs of gd/capture.gd that draw the walk, the second a repeat for the
// flicker check, and the streams they leave for the detectors.
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { z } from 'zod'

import { jobOf, type Context } from '../core/operations.ts'
import { lensOf } from './capture-file.ts'
import { outcomeOf, requireStage, runStage, type Staged } from './stage.ts'
import type { WalkInput, WalkPlan } from './walk-input.ts'
import { frameForward } from './walk-path.ts'
import type { Streams } from './walk-report.ts'

const walkOutcome = z.looseObject({
  cuts: z.array(z.looseObject({ frame: z.number(), drawn: z.number() })),
  late: z.number(),
})

type Drawing = Readonly<{
  plan: WalkPlan
  streams: Readonly<Record<string, string>>
  starts?: readonly number[]
}>

/**
 * One drawing of the walk through gd/capture.gd: the first records the frames and every stream;
 * a repeat records the motion stream alone, starting each cut where the first run did.
 * @param ctx - The operation's context.
 * @param input - The walk's input.
 * @param drawing - The file, the plan, the streams to write, and the first run's cut starts.
 * @returns The staged run, passed.
 */
async function drawWalk(ctx: Context, input: WalkInput, drawing: Drawing): Promise<Staged> {
  const { plan } = drawing
  const { file } = plan
  const sampled = new Set(plan.sampled)
  const job = {
    mode: 'walk',
    size: plan.size,
    lens: lensOf(file),
    settle: file.settle,
    lead: file.lead,
    walk: {
      frames: plan.frames.map((frame) => ({
        p: frame.at,
        f: frameForward(frame),
        cut: frame.cut,
        state: frame.state,
        sampled: sampled.has(frame.index),
      })),
      states: file.states ?? [{ name: 'default' }],
      ...drawing.streams,
      starts: drawing.starts ?? [],
      slack: drawing.starts === undefined && input.repeat ? file.lead.slack : 0,
    },
  }
  const hook = { scene: input.scene ?? file.scene, setup: input.setup ?? file.setup }
  const staged = await runStage(ctx, hook, job, {
    runner: 'capture.gd',
    render: input.render,
    display: input.display,
    timeout: input.timeout,
    allowErrors: input.allowErrors,
    extra: ['--resolution', '320x180', '--fixed-fps', String(input.fps)],
  })
  requireStage(staged, 'SCENE_WALK_FAILED', 'scene walk')
  return staged
}

/** The walk drawn: the first run, its streams, how the runs compare, and the frames folder. */
export type Drawn = Readonly<{ first: Staged; streams: Streams; runs: string; dir: string }>

/**
 * Draws the walk into `out`/frames, then again unless --repeat=false, and reads the streams.
 * @param ctx - The operation's context.
 * @param input - The walk's input.
 * @param walk - The plan and the output folder.
 * @returns What was drawn.
 */
export async function drawWalks(
  ctx: Context,
  input: WalkInput,
  walk: Readonly<{ plan: WalkPlan; out: string }>,
): Promise<Drawn> {
  const dir = join(walk.out, 'frames')
  mkdirSync(dir, { recursive: true })
  const own = jobOf(ctx).directory
  const stream = (name: string) => join(own, `${name}.rgb`)
  const [motion, repeat, detail, mask] = [
    stream('motion'),
    stream('repeat'),
    stream('detail'),
    stream('mask'),
  ]
  const first = await drawWalk(ctx, input, { ...walk, streams: { dir, motion, detail, mask } })
  const starts = outcomeOf(first, walkOutcome, 'capture.gd').cuts.map((cut) => cut.drawn)
  const second = input.repeat
    ? outcomeOf(
        await drawWalk(ctx, input, { ...walk, streams: { motion: repeat }, starts }),
        walkOutcome,
        'capture.gd',
      )
    : null
  const streams: Streams = {
    motion: readFileSync(motion),
    repeat: second?.late === 0 ? readFileSync(repeat) : null,
    detail: readFileSync(detail),
    mask: readFileSync(mask),
  }
  return { first, streams, runs: runsText(second), dir }
}

/**
 * How the runs compare, as the result words it: one run, two aligned (so run-flicker is checked),
 * or two whose repeat came late to a cut (so it is not).
 * @param second - The repeat's outcome, null with --repeat=false.
 * @param second.late - Frames the repeat reached its latest cut after the first run did.
 * @returns The words.
 */
export function runsText(second: Readonly<{ late: number }> | null): string {
  if (second === null) return 'one run (--repeat=false): no run-flicker check'
  return second.late === 0
    ? 'two runs, aligned'
    : `two runs, NOT aligned, so no run-flicker check: the repeat reached a cut ${second.late} frames after the first run did. A setup that waits on real time (an asynchronous build or load) takes a different number of frames each run; raise the path file's lead.slack above that, or pass --repeat=false`
}
