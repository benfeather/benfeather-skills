// scene walk's flags: runs every detector over the runner's raw streams and groups each kind's
// findings on neighbouring frames into one flag, placed by its peak frame's pose.
import { valueAt } from '../core/narrow.ts'
import type { Vec3 } from './camera-aim.ts'
import { differenceGrid, lumaPlane, rowElevations, type Plane, type Region } from './walk-blocks.ts'
import {
  motionBlock,
  runFlicker,
  blink,
  still,
  type Finding,
  type Kind,
  type Tuning,
} from './walk-detect.ts'
import { nearReach, type Moment } from './walk-motion.ts'
import type { WalkFrame } from './walk-path.ts'
import type { Streams } from './walk-streams.ts'
import { holes, stretch } from './walk-surface.ts'

/** What the detectors need of the walk: its frames, which are sampled, the frame size and fov. */
export type Walk = Readonly<{
  frames: readonly WalkFrame[]
  sampled: readonly number[]
  size: readonly [number, number]
  fov: number
}>

/** A flag: one kind's findings on neighbouring frames, placed by the frame where it peaks. */
export type Flag = Readonly<{
  kind: Kind
  first: number
  last: number
  peak: number
  score: number
  region: string
  state: number
  segment: string
  time: number
  at: Vec3
  yaw: number
  pitch: number
}>

const centi = (value: number): number => Math.round(value * 100) / 100

export type Found = Readonly<{ frame: number; rank: number; finding: Finding }>

/**
 * The region as the report words it: "x 10-40% y 60-100%".
 * @param region - The region.
 * @returns Its words.
 */
const regionText = (region: Region): string =>
  `x ${percent(region.x0)}-${percent(region.x1)}% y ${percent(region.y0)}-${percent(region.y1)}%`

const percent = (fraction: number): number => Math.round(fraction * 100)

/**
 * How near geometry must be, in metres, to be swept past the lens too fast for blink to judge: each
 * frame's near mask holds only that.
 * @param walk - The walk.
 * @param tuning - The thresholds.
 * @returns Each frame's distance, 0 where the camera does not move.
 */
export const nearGeometry = (walk: Omit<Walk, 'sampled'>, tuning: Tuning): number[] =>
  nearReach(
    walk.frames,
    { width: walk.size[0] / 4, height: walk.size[1] / 4, fov: walk.fov },
    tuning.blinkSweep * motionBlock,
  )

/**
 * Every detector's findings over the walk, each with the frame it is on and its rank in the series
 * its detector reads (every frame, or the sampled ones), so neighbours group.
 * @param walk - The walk.
 * @param streams - The runner's streams.
 * @param tuning - The thresholds.
 * @returns The findings.
 */
export function findAll(walk: Walk, streams: Streams, tuning: Tuning): Found[] {
  return [...temporalFindings(walk, streams, tuning), ...sampledFindings(walk, streams, tuning)]
}

function temporalFindings(walk: Walk, streams: Streams, tuning: Tuning): Found[] {
  const [width, height] = [walk.size[0] / 4, walk.size[1] / 4]
  const bytes = width * height * 3
  const plane = (data: Uint8Array): Plane => lumaPlane({ width, height, data })
  const found: Found[] = []
  const keep = (frame: number, finding: Finding | null) => {
    if (finding !== null) found.push({ frame, rank: frame, finding })
  }
  const blinkAt = (index: number, planes: Moment['planes']): Finding | null => {
    const pose = (at: number) => valueAt(walk.frames, at)
    const poses = [pose(index - 1), pose(index), pose(index + 1)] as const
    const mask = streams.near(index, width * height * 4)
    const near = mask === null ? null : alphaOf(mask)
    return blink({ planes, poses, fov: walk.fov, near }, tuning)
  }
  let before: Plane | null = null
  let now: Plane | null = null
  for (const frame of walk.frames) {
    const next = plane(streams.motion(frame.index, bytes))
    const repeated = streams.repeat?.(frame.index, bytes) ?? null
    if (repeated !== null) keep(frame.index, runFlicker(next, plane(repeated), tuning))
    if (frame.cut) [before, now] = [null, null]
    if (now !== null && frame.still)
      keep(frame.index, still(differenceGrid(now, next, motionBlock), tuning))
    if (before !== null && now !== null)
      keep(frame.index - 1, blinkAt(frame.index - 1, [before, now, next]))
    ;[before, now] = [now, next]
  }
  return found
}

/**
 * A geometry mask's alpha.
 * @param mask - Its bytes, RGBA8.
 * @returns The alpha of each pixel.
 */
const alphaOf = (mask: Uint8Array): Uint8Array => mask.filter((_, at) => at % 4 === 3)

function sampledFindings(walk: Walk, streams: Streams, tuning: Tuning): Found[] {
  const [width, height] = [walk.size[0] / 4, walk.size[1] / 4]
  const [detailWidth, detailHeight] = [walk.size[0] / 2, walk.size[1] / 2]
  return walk.sampled.flatMap((index, rank) => {
    const frame = valueAt(walk.frames, index)
    const beauty = lumaPlane({
      width,
      height,
      data: streams.motion(index, width * height * 3),
    })
    const alpha = alphaOf(streams.mask(rank, width * height * 4))
    const elevations = rowElevations(frame.pitch, walk.fov, height)
    const detail = lumaPlane({
      width: detailWidth,
      height: detailHeight,
      data: streams.detail(rank, detailWidth * detailHeight * 3),
    })
    const findings = [
      ...holes(beauty, { width, height, alpha }, elevations, tuning),
      stretch(detail, tuning),
    ]
    return findings.flatMap((finding) =>
      finding === null ? [] : [{ frame: index, rank, finding }],
    )
  })
}

/**
 * Groups each kind's findings whose ranks follow on into one flag, placed by its highest score.
 * @param found - The findings.
 * @param frames - The walk's frames, for the peak's pose.
 * @returns The flags, by first frame.
 */
export function groupFlags(found: readonly Found[], frames: readonly WalkFrame[]): Flag[] {
  const sorted = found.toSorted(
    (a, b) => a.finding.kind.localeCompare(b.finding.kind) || a.rank - b.rank,
  )
  const groups: Found[][] = []
  for (const each of sorted) {
    const open = groups.at(-1)
    const tail = open?.at(-1)
    if (
      open !== undefined &&
      tail?.finding.kind === each.finding.kind &&
      each.rank - tail.rank <= 1
    )
      open.push(each)
    else groups.push([each])
  }
  return groups
    .map((group): Flag => {
      const peak = group.reduce((best, each) =>
        each.finding.score > best.finding.score ? each : best,
      )
      const frame = valueAt(frames, peak.frame)
      const first = valueAt(group, 0)
      return {
        kind: peak.finding.kind,
        first: first.frame,
        last: valueAt(group, group.length - 1).frame,
        peak: peak.frame,
        score: peak.finding.score,
        region: regionText(peak.finding.region),
        state: frame.state,
        segment: frame.segment,
        time: Math.round(frame.time * 1000) / 1000,
        at: [centi(frame.at[0]), centi(frame.at[1]), centi(frame.at[2])],
        yaw: Math.round(frame.yaw * 10) / 10,
        pitch: Math.round(frame.pitch * 10) / 10,
      }
    })
    .toSorted((a, b) => a.first - b.first)
}

/** Flags the text result lists; the report holds them all. */
const listedFlags = 30

/**
 * A flag's line in the result.
 * @param flag - The flag.
 * @returns The line.
 */
const flagLine = (flag: Flag): string =>
  `${flag.kind} frames ${flag.first}-${flag.last} peak #${flag.peak} (${flag.time}s, ${flag.segment}) at ${flag.at.join(',')} yaw ${flag.yaw} pitch ${flag.pitch}: score ${flag.score}, ${flag.region}`

/**
 * The flags as the text result lists them: the first listedFlags lines, or "none", and a warning
 * when the report holds more.
 * @param flags - The flags.
 * @returns The lines, and the warning when some are left out.
 */
export function flagLines(flags: readonly Flag[]): { flags: string[]; warning?: string } {
  if (flags.length === 0) return { flags: ['none'] }
  const lines = flags.slice(0, listedFlags).map((flag) => flagLine(flag))
  return flags.length > listedFlags
    ? { flags: lines, warning: `${flags.length} flags; report.json lists the rest` }
    : { flags: lines }
}

/**
 * Each kind's count of flags.
 * @param flags - The flags.
 * @returns The counts, by kind.
 */
export const countKinds = (flags: readonly Flag[]): Record<string, number> => {
  const counts: Record<string, number> = {}
  for (const flag of flags) counts[flag.kind] = (counts[flag.kind] ?? 0) + 1
  return counts
}
