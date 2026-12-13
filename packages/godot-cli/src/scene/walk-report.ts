// scene walk's flags: runs every detector over the runner's raw streams and groups each kind's
// findings on neighbouring frames into one flag, placed by its peak frame's pose.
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
import type { WalkFrame } from './walk-path.ts'
import { holes, stretch } from './walk-surface.ts'

/** The runner's streams: every frame shrunk 4x (two runs' when repeated), each sampled frame
 * shrunk 2x, and each sampled frame's geometry mask at 4x. */
export type Streams = Readonly<{
  motion: Buffer
  repeat: Buffer | null
  detail: Buffer
  mask: Buffer
}>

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

type Found = Readonly<{ frame: number; rank: number; finding: Finding }>

const slice = (buffer: Buffer, index: number, bytes: number): Uint8Array =>
  buffer.subarray(index * bytes, (index + 1) * bytes)

/**
 * The region as the report words it: "x 10-40% y 60-100%".
 * @param region - The region.
 * @returns Its words.
 */
export const regionText = (region: Region): string =>
  `x ${percent(region.x0)}-${percent(region.x1)}% y ${percent(region.y0)}-${percent(region.y1)}%`

const percent = (fraction: number): number => Math.round(fraction * 100)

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
  const plane = (buffer: Buffer, index: number): Plane =>
    lumaPlane({ width, height, data: slice(buffer, index, bytes) })
  const found: Found[] = []
  const keep = (frame: number, finding: Finding | null) => {
    if (finding !== null) found.push({ frame, rank: frame, finding })
  }
  let before: Plane | null = null
  let now: Plane | null = null
  for (const frame of walk.frames) {
    const next = plane(streams.motion, frame.index)
    if (streams.repeat !== null)
      keep(frame.index, runFlicker(next, plane(streams.repeat, frame.index), tuning))
    if (frame.cut) [before, now] = [null, null]
    if (now !== null && frame.still)
      keep(frame.index, still(differenceGrid(now, next, motionBlock), tuning))
    if (before !== null && now !== null) keep(frame.index - 1, blinkAt([before, now, next], tuning))
    ;[before, now] = [now, next]
  }
  return found
}

/**
 * Whether the middle of three consecutive frames blinks.
 * @param planes - The frames before, at and after it.
 * @param tuning - The thresholds.
 * @returns blink's finding.
 */
const blinkAt = (planes: readonly [Plane, Plane, Plane], tuning: Tuning): Finding | null =>
  blink(
    {
      before: differenceGrid(planes[0], planes[1], motionBlock),
      after: differenceGrid(planes[1], planes[2], motionBlock),
      across: differenceGrid(planes[0], planes[2], motionBlock),
    },
    tuning,
  )

function sampledFindings(walk: Walk, streams: Streams, tuning: Tuning): Found[] {
  const [width, height] = [walk.size[0] / 4, walk.size[1] / 4]
  const [detailWidth, detailHeight] = [walk.size[0] / 2, walk.size[1] / 2]
  return walk.sampled.flatMap((index, rank) => {
    const frame = walk.frames[index]
    if (frame === undefined) return []
    const beauty = lumaPlane({
      width,
      height,
      data: slice(streams.motion, index, width * height * 3),
    })
    const alpha = Uint8Array.from(
      slice(streams.mask, rank, width * height * 4).filter((_, at) => at % 4 === 3),
    )
    const elevations = rowElevations(frame.pitch, walk.fov, height)
    const detail = lumaPlane({
      width: detailWidth,
      height: detailHeight,
      data: slice(streams.detail, rank, detailWidth * detailHeight * 3),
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
    .flatMap((group): Flag[] => {
      const peak = group.reduce((best, each) =>
        each.finding.score > best.finding.score ? each : best,
      )
      const frame = frames[peak.frame]
      const first = group[0]
      if (frame === undefined || first === undefined) return []
      return [
        {
          kind: peak.finding.kind,
          first: first.frame,
          last: group.at(-1)?.frame ?? first.frame,
          peak: peak.frame,
          score: peak.finding.score,
          region: regionText(peak.finding.region),
          state: frame.state,
          segment: frame.segment,
          time: Math.round(frame.time * 1000) / 1000,
          at: [centi(frame.at[0]), centi(frame.at[1]), centi(frame.at[2])],
          yaw: Math.round(frame.yaw * 10) / 10,
          pitch: Math.round(frame.pitch * 10) / 10,
        },
      ]
    })
    .toSorted((a, b) => a.first - b.first)
}
