// scene walk's drawing: the runs of gd/capture.gd that draw the walk, the second a repeat for the
// flicker check, and the streams they leave for the detectors.
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'

import { z } from 'zod'

import type { Context } from '../core/operations.ts'
import { lensOf } from './capture-file.ts'
import { outcomeOf, rendererFact, requireStage, runStage, type Staged } from './stage.ts'
import type { WalkInput, WalkPlan } from './walk-input.ts'
import { frameForward } from './walk-path.ts'
import { sparseReader, streamReader, type Streams } from './walk-streams.ts'

const walkOutcome = z.looseObject({
  cuts: z.array(z.looseObject({ frame: z.number(), drawn: z.number() })),
  late: z.number(),
  written: z.array(z.number()),
  near: z.array(z.number()),
})

type Drawing = Readonly<{
  plan: WalkPlan
  /** The frames folder and the streams to write; and for a repeat, what it is compared with. */
  files: Readonly<Record<string, string | number>>
  starts?: readonly number[]
  /** How near, in metres, geometry must be to cover each frame's near mask; none is drawn at 0. */
  near?: readonly number[]
}>

/**
 * One drawing of the walk through gd/capture.gd: the first records every frame and stream; a repeat
 * records the frames that differ and their motion stream, starting each cut where the first did.
 * @param ctx - The operation's context.
 * @param input - The walk's input.
 * @param drawing - The plan, the files to write, and the first run's cut starts.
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
        near: drawing.near?.[frame.index] ?? 0,
      })),
      states: file.states ?? [{ name: 'default' }],
      ...drawing.files,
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

/** The walk drawn: what drew it, the first run's streams, how the runs compare, and each run's frames. */
export type Drawn = Readonly<{
  renderer: string
  streams: Streams
  runs: string
  frames: Readonly<{ first: string; repeat: string }>
}>

/**
 * Draws the walk, then again unless --repeat=false, into `dir`: every frame of the first run, those
 * of the second that differ from the first's by `floor`, and the streams.
 * @param ctx - The operation's context.
 * @param input - The walk's input.
 * @param walk - The plan, the folder to draw into, the least change (0-255) that is flicker, and how
 *   near, in metres, geometry must be to cover each frame's near mask (nearGeometry).
 * @returns What was drawn.
 */
export async function drawWalks(
  ctx: Context,
  input: WalkInput,
  walk: Readonly<{ plan: WalkPlan; dir: string; floor: number; near: readonly number[] }>,
): Promise<Drawn> {
  const { plan } = walk
  const at = (name: string) => join(walk.dir, name)
  const frames = { first: at('frames'), repeat: at('repeat') }
  for (const dir of Object.values(frames)) mkdirSync(dir, { recursive: true })
  const [motion, repeat] = [at('motion.rgb'), at('repeat.rgb')]
  const [detail, mask, near] = [at('detail.rgb'), at('mask.rgba'), at('near.rgba')]
  const first = await drawWalk(ctx, input, {
    plan,
    files: { dir: frames.first, motion, detail, mask, near },
    near: walk.near,
  })
  const drawn = outcomeOf(first, walkOutcome, 'capture.gd')
  const starts = drawn.cuts.map((cut) => cut.drawn)
  const files = { dir: frames.repeat, motion: repeat, against: motion, floor: walk.floor }
  const second = input.repeat
    ? outcomeOf(await drawWalk(ctx, input, { plan, files, starts }), walkOutcome, 'capture.gd')
    : null
  const streams: Streams = {
    motion: streamReader(motion),
    repeat: second?.late === 0 ? sparseReader(streamReader(repeat), second.written) : null,
    detail: streamReader(detail),
    mask: streamReader(mask),
    near: sparseReader(streamReader(near), drawn.near),
  }
  return { renderer: rendererFact(first), streams, runs: runsText(second), frames }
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
