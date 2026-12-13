// The scene walk command: the camera walks a path file's segments through a scene at a fixed fps,
// drawing every frame offscreen; the walk comes back as contact sheets, a per-frame manifest, an
// MP4 and a report of the frames its detectors flag.
import { join } from 'node:path'

import { define, type Context } from '../core/operations.ts'
import { outputPath } from '../output/output-path.ts'
import { rendererFact } from './stage.ts'
import { defaultTuning, tuningOf } from './walk-detect.ts'
import { walkSheets, walkVideo, writeWalkFiles } from './walk-outputs.ts'
import { findAll, groupFlags, type Flag } from './walk-report.ts'
import { planWalk, walkSchema, type WalkInput } from './walk-input.ts'
import { drawWalks } from './walk-run.ts'

/** Flags the text result lists; the report holds them all. */
const listedFlags = 30

/** What scene walk reports. */
export interface WalkData {
  readonly renderer: string
  readonly out: string
  readonly frames: string
  readonly runs: string
  readonly sheets: readonly string[]
  readonly flagged?: string
  readonly video: string
  readonly manifest: string
  readonly report: string
  readonly flags: readonly string[]
  readonly warning?: string
}

/**
 * A flag's line in the result.
 * @param flag - The flag.
 * @returns The line.
 */
export const flagLine = (flag: Flag): string =>
  `${flag.kind} frames ${flag.first}-${flag.last} peak #${flag.peak} (${flag.time}s, ${flag.segment}) at ${flag.at.join(',')} yaw ${flag.yaw} pitch ${flag.pitch}: score ${flag.score}, ${flag.region}`

/**
 * Each kind's count of flags.
 * @param flags - The flags.
 * @returns The counts, by kind.
 */
const countKinds = (flags: readonly Flag[]): Record<string, number> => {
  const counts: Record<string, number> = {}
  for (const flag of flags) counts[flag.kind] = (counts[flag.kind] ?? 0) + 1
  return counts
}

/**
 * Plans, draws and checks the walk, then writes what it leaves for its reader.
 * @param ctx - The operation's context.
 * @param input - The walk's input.
 * @returns The walk's report.
 */
async function walk(ctx: Context, input: WalkInput): Promise<WalkData> {
  const tuning = tuningOf(input.tune)
  const plan = planWalk(ctx, input)
  const out = outputPath(ctx, {
    asked: input.out,
    name: 'walk',
    kind: 'folder',
    overwrite: input.overwrite,
  })
  const { first, streams, runs, dir } = await drawWalks(ctx, input, { plan, out })
  const { frames, sampled, states, size, file } = plan
  const flags = groupFlags(
    findAll({ frames, sampled, size, fov: file.fov }, streams, tuning),
    frames,
  )
  const report = {
    tuning,
    defaults: defaultTuning,
    runs,
    frames: frames.length,
    sampled: sampled.length,
    counts: countKinds(flags),
    flags,
  }
  const written = writeWalkFiles(out, { frames, sampled, states, dir, report })
  const { sheets, flagged } = await walkSheets(ctx, { frames, sampled, flags, dir, out })
  const video = await walkVideo(ctx, { dir, fps: input.fps, output: join(out, 'walk.mp4') })
  return {
    renderer: rendererFact(first),
    out,
    frames: `${frames.length} at ${input.fps} fps, ${sampled.length} sampled`,
    runs,
    sheets,
    ...(flagged === undefined ? {} : { flagged }),
    video,
    ...written,
    flags:
      flags.length === 0 ? ['none'] : flags.slice(0, listedFlags).map((flag) => flagLine(flag)),
    ...(flags.length > listedFlags
      ? { warning: `${flags.length} flags; report.json lists the rest` }
      : {}),
  }
}

define({
  name: 'scene walk',
  description:
    "Walk a camera along a path file through a scene and record it, for an agent to review a whole map. The path file (JSON) names the scene, an optional setup hook, the lens, the settle's tuning, optional states (each a name and keys of the project's own, applied by the hook's apply_view, such as a time of day; the walk runs once per state) and segments: each a name, keys (waypoints: at, a look target or yaw and pitch in degrees, else level along the travel; hold seconds; spin seconds to turn 360 degrees there) and seconds or speed (m/s, default 3). Positions follow a Catmull-Rom spline at constant speed. The hook is scene views' (mount, prepare, setup, apply_view). The game runs at exactly --fps frames a game second (--fixed-fps), drawn offscreen; each segment's first frame jumps the camera and waits for the picture to settle. Writes frames/NNNNN.png for every frame, walk.mp4 (with ffmpeg), sheet-NN.png contact sheets of 16 sampled frames each (every --every frames, or each --stride-m metres or 30 degrees turned; default 2 m), captioned with frame, time, place, yaw and pitch, manifest.json (every frame's time, state, segment, pose and PNG), and report.json of flags, with flagged.png tiling each flag's peak frame. Flags: run-flicker (the walk drawn twice, unless --repeat=false, and blocks differing between the runs), spike (a block changing many times more than in its neighbouring frames), still (blocks changing while the camera holds still), hole (no geometry at least 3 degrees below the horizon, from an unshaded geometry-only view), black (geometry drawn near-black there), stretch (blocks of parallel streaks). Each threshold is a --tune KEY=VALUE; the skill's walk section lists each detector's false positives.",
  schema: walkSchema,
  positional: ['path'],
  job: true,
  readsMarkdown: false,
  exclusive: true,
  needs: { disk: true, memory: true },
  dev: true,
  handler: walk,
})
