// The scene walk command: the camera walks a path file's segments through a scene at a fixed fps,
// drawing every frame offscreen; the walk comes back as contact sheets, a per-frame manifest, an
// MP4, a report of the frames its detectors flag, and the full-size frames any of those name.
import { existsSync, rmSync } from 'node:fs'
import { join } from 'node:path'

import { define, jobOf, type Context } from '../core/operations.ts'
import { outputPath } from '../output/output-path.ts'
import { defaultTuning, tuningOf, type Tuning } from './walk-detect.ts'
import { flagImages, framePath, keepFrames, keptFrames } from './walk-frames.ts'
import { walkSheets, walkVideo, writeWalkFiles } from './walk-outputs.ts'
import {
  countKinds,
  findAll,
  flagLines,
  groupFlags,
  nearGeometry,
  type Flag,
} from './walk-report.ts'
import { planWalk, walkSchema, type WalkInput, type WalkPlan } from './walk-input.ts'
import { drawWalks, type Drawn } from './walk-run.ts'

/** What scene walk reports. */
interface WalkData {
  readonly renderer: string
  readonly out: string
  readonly frames: string
  readonly runs: string
  readonly sheets: readonly string[]
  readonly flagged: readonly string[]
  readonly video: string
  readonly manifest: string
  readonly report: string
  readonly counts: Readonly<Record<string, number>>
  readonly flags: readonly string[]
  readonly warning?: string
}

/**
 * Plans, draws and checks the walk, then writes what it leaves for its reader. The drawing (every
 * frame and the raw streams) stays in the job's folder and is removed however the walk ends.
 * @param ctx - The operation's context.
 * @param input - The walk's input.
 * @returns The walk's report.
 */
async function walk(ctx: Context, input: WalkInput): Promise<WalkData> {
  const plan = planWalk(ctx, input)
  const out = outputPath(ctx, {
    asked: input.out,
    name: 'walk',
    kind: 'folder',
    overwrite: input.overwrite,
  })
  const drawing = join(jobOf(ctx).directory, 'drawing')
  try {
    return await drawAndCheck(ctx, input, { plan, out, drawing })
  } finally {
    rmSync(drawing, { recursive: true, force: true })
  }
}

/**
 * Draws the walk and runs its detectors over the drawing.
 * @param ctx - The operation's context.
 * @param input - The walk's input.
 * @param to - The plan, the folder to draw into, and the detectors' thresholds.
 * @returns What was drawn, and its flags.
 */
async function drawAndFlag(
  ctx: Context,
  input: WalkInput,
  to: Readonly<{ plan: WalkPlan; dir: string; tuning: Tuning }>,
): Promise<Readonly<{ drawn: Drawn; flags: Flag[] }>> {
  const { plan, dir, tuning } = to
  const { frames, sampled, size, file } = plan
  const checked = { frames, sampled, size, fov: file.fov }
  const near = nearGeometry(checked, tuning)
  const drawn = await drawWalks(ctx, input, { plan, dir, floor: tuning.runBlock, near })
  return { drawn, flags: groupFlags(findAll(checked, drawn.streams, tuning), frames) }
}

async function drawAndCheck(
  ctx: Context,
  input: WalkInput,
  to: Readonly<{ plan: WalkPlan; out: string; drawing: string }>,
): Promise<WalkData> {
  const { plan, out } = to
  const { frames, sampled, states } = plan
  const tuning = tuningOf(input.tune)
  const { drawn, flags } = await drawAndFlag(ctx, input, { plan, dir: to.drawing, tuning })
  const kept = join(out, 'frames')
  const keep = keptFrames(sampled, flags)
  await keepFrames(ctx, { frames: keep, flags }, { ...drawn.frames, out, kept })
  const [video, { sheets, flagged, sheetOf }] = await Promise.all([
    walkVideo(ctx, { dir: drawn.frames.first, fps: input.fps, output: join(out, 'walk.mp4') }),
    walkSheets(ctx, { frames, sampled, states, flags, kept, out }),
  ])
  const counts = countKinds(flags)
  const report = {
    tuning,
    defaults: defaultTuning,
    runs: drawn.runs,
    frames: frames.length,
    sampled: sampled.length,
    counts,
    flags: flags.map((flag, index) => ({
      number: index + 1,
      ...flag,
      sheet: sheetOf[index],
      images: flagImages(kept, flag).map((image) => image.path),
    })),
  }
  const images = new Map(keep.map((index) => [index, framePath(kept, index)]))
  const written = writeWalkFiles(out, { frames, sampled, states, images, report })
  if (existsSync(video)) jobOf(ctx).artifact(video)
  return {
    renderer: drawn.renderer,
    out,
    frames: `${frames.length} at ${input.fps} fps, ${sampled.length} sampled; ${keep.length} kept in ${kept}`,
    runs: drawn.runs,
    sheets,
    flagged,
    video,
    ...written,
    counts,
    ...flagLines(flags),
  }
}

define({
  name: 'scene walk',
  description:
    "Walk a camera along a path file through a scene and record it, for an agent to review a whole map. The path file (JSON) names the scene, an optional setup hook, the lens, the settle's tuning, optional states (each a name and keys of the project's own, applied by the hook's apply_view, such as a time of day; the walk runs once per state) and segments: each a name, keys (waypoints: at, a look target or yaw and pitch in degrees, else level along the travel; hold seconds; spin seconds to turn 360 degrees there) and seconds or speed (m/s, default 3). Positions follow a Catmull-Rom spline at constant speed. The hook is scene views' (mount, prepare, setup, apply_view). The game runs at exactly --fps frames a game second (--fixed-fps), drawn offscreen; each segment's first frame jumps the camera and waits for the picture to settle. Writes walk.mp4 of every frame (with ffmpeg), sheet-NN.png contact sheets of 16 sampled frames each (every --every frames, or each --stride-m metres or 30 degrees turned; default 2 m), captioned with frame, time, place, yaw and pitch, manifest.json (every frame's time, state, segment, pose and kept image), report.json of flags, and flagged-NN.png sheets tiling every flag: its peak frame, with the frame before for blink and still, and the repeat's frame and a heatmap of where the two differ for run-flicker. frames/NNNNN.jpg keeps at full size each frame that is sampled or that a flag names, and no other, so a long walk stays small; --every 1 samples, and so keeps, them all. Flags: run-flicker (the walk drawn twice, unless --repeat=false, and blocks differing between the runs by more than a few pixels' sway), blink (a block that changes into one frame and back out of it, while it holds still across the two frames around it, unless the camera's motion explains it), still (blocks changing while the camera holds still), hole (no geometry at least 3 degrees below the horizon, from an unshaded geometry-only view), black (geometry drawn near-black there), stretch (blocks of parallel streaks). Each threshold is a --tune KEY=VALUE; the skill's walk section lists each detector's false positives.",
  schema: walkSchema,
  positional: ['path'],
  job: true,
  readsMarkdown: false,
  exclusive: true,
  needs: { disk: true, memory: true },
  dev: true,
  handler: walk,
})
