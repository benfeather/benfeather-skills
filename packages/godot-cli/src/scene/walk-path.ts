// A path file and the camera poses scene walk draws from it: segments of waypoints, interpolated
// by Catmull-Rom splines (positions at constant speed by arc length, yaw and pitch by key), with
// holds and 360° turns at a waypoint, one pose per frame at a fixed fps.

import { z } from 'zod'

import { valueAt } from '../core/narrow.ts'
import { anglesOf, forwardOf, towards, type Vec3 } from './camera-aim.ts'
import { captureFileFields, vec3 } from './capture-file.ts'

/** Metres a second a segment moves when it gives neither seconds nor speed. */
export const defaultSpeed = 3
/** Arc-length samples per span between two waypoints. */
const arcSteps = 32

const waypoint = z
  .strictObject({
    at: vec3,
    look: vec3.optional(),
    yaw: z.number().optional(),
    pitch: z.number().optional(),
    hold: z.number().nonnegative().default(0),
    spin: z.number().nonnegative().default(0),
  })
  .refine((key) => key.look === undefined || key.yaw === undefined, {
    message: 'give look or yaw, not both',
  })

/** A waypoint: where the camera passes, where it looks, and how long it holds and turns there. */
export type Waypoint = z.infer<typeof waypoint>

const segment = z
  .strictObject({
    name: z.string().min(1),
    keys: z.array(waypoint).min(1),
    seconds: z.number().positive().optional(),
    speed: z.number().positive().optional(),
  })
  .refine((given) => given.seconds === undefined || given.speed === undefined, {
    message: 'give seconds or speed, not both',
  })

/** A segment: waypoints walked in one go, the camera jumping to its first. */
export type Segment = z.infer<typeof segment>

/** What a path file holds: the capture fields, optional states, and the segments. */
export const pathFile = z.strictObject({
  ...captureFileFields,
  states: z
    .array(z.looseObject({ name: z.string().min(1) }))
    .min(1)
    .optional(),
  segments: z.array(segment).min(1),
})

/** A path file once read. */
export type PathFile = z.infer<typeof pathFile>

/** A camera pose: where it stands, and its yaw and pitch in degrees. */
export type Pose = Readonly<{ at: Vec3; yaw: number; pitch: number }>

/** One frame of a walk: its pose, and where in the walk it falls. */
export type WalkFrame = Pose &
  Readonly<{
    index: number
    time: number
    state: number
    segment: string
    /** The camera jumped here: the first frame of a segment, or of a state. */
    cut: boolean
    /** The camera has not moved since the frame before. */
    still: boolean
  }>

type Event = Readonly<{ kind: 'hold' | 'spin' | 'move'; key: number; seconds: number }>

/**
 * A uniform Catmull-Rom curve's value between b and c, from the four values around it.
 * @param values - a, b, c and d.
 * @param u - 0 at b to 1 at c.
 * @returns The value.
 */
function cr(values: readonly [number, number, number, number], u: number): number {
  const [a, b, c, d] = values
  return (
    0.5 *
    (2 * b +
      (c - a) * u +
      (2 * a - 5 * b + 4 * c - d) * u * u +
      (3 * b - a - 3 * c + d) * u * u * u)
  )
}

/**
 * A Catmull-Rom spline through values, the ends extended by reflection.
 * @param values - The values at each key, each a list of components.
 * @returns The point on span `span` at `u` (0-1).
 */
function spline(values: readonly (readonly number[])[]): (span: number, u: number) => number[] {
  const at = (index: number): readonly number[] => {
    const last = values.length - 1
    if (index < 0) return reflect(valueAt(values, 0), valueAt(values, Math.min(1, last)))
    if (index > last) return reflect(valueAt(values, last), valueAt(values, Math.max(0, last - 1)))
    return valueAt(values, index)
  }
  return (span, u) => {
    const [a, b, c, d] = [at(span - 1), at(span), at(span + 1), at(span + 2)]
    return b.map((value, axis) =>
      cr([valueAt(a, axis), value, valueAt(c, axis), valueAt(d, axis)], u),
    )
  }
}

const reflect = (end: readonly number[], next: readonly number[]): number[] =>
  end.map((value, axis) => 2 * value - valueAt(next, axis))

/**
 * Each waypoint's yaw and pitch: its look, else its yaw and pitch, else level along its travel.
 * Yaws are unwrapped, so each turns the short way from the one before.
 * @param keys - The waypoints.
 * @returns Each waypoint's [yaw, pitch].
 */
export function keyAngles(keys: readonly Waypoint[]): [number, number][] {
  let last: number | undefined
  return keys.map((_, index) => {
    const { yaw, pitch } = keyAngle(keys, index)
    const unwrapped = last === undefined ? yaw : last + ((((yaw - last) % 360) + 540) % 360) - 180
    last = unwrapped
    return [unwrapped, pitch]
  })
}

function keyAngle(keys: readonly Waypoint[], index: number): { yaw: number; pitch: number } {
  const key = valueAt(keys, index)
  if (key.look !== undefined) return anglesOf(towards(key.at, key.look))
  if (key.yaw !== undefined) return { yaw: key.yaw, pitch: key.pitch ?? 0 }
  const travel = towards(keys[index - 1]?.at ?? key.at, keys[index + 1]?.at ?? key.at)
  const level = Math.hypot(travel[0], travel[2]) > 1e-9
  return { yaw: level ? anglesOf([travel[0], 0, travel[2]]).yaw : 0, pitch: key.pitch ?? 0 }
}

/**
 * The cumulative arc length along a span, at arcSteps + 1 evenly spaced u.
 * @param point - The spline.
 * @param span - The span.
 * @returns The lengths, from 0 to the span's whole length.
 */
function arcTable(point: (span: number, u: number) => number[], span: number): number[] {
  const table = [0]
  let previous = point(span, 0)
  for (let step = 1; step <= arcSteps; step += 1) {
    const next = point(span, step / arcSteps)
    table.push(arcLength(table) + gap(previous, next))
    previous = next
  }
  return table
}

const arcLength = (table: readonly number[]): number => valueAt(table, table.length - 1)

const gap = (a: readonly number[], b: readonly number[]): number =>
  Math.hypot(...b.map((value, axis) => value - valueAt(a, axis)))

/**
 * The u at which a span has covered `fraction` of its arc length.
 * @param table - The span's arcTable.
 * @param fraction - 0-1.
 * @returns The u, 0-1.
 */
function arcU(table: readonly number[], fraction: number): number {
  const goal = fraction * arcLength(table)
  const step = table.findIndex((length) => length >= goal)
  if (step <= 0) return 0
  // step is the first entry to reach goal, so the one before it falls short: to > from.
  const [from, to] = [valueAt(table, step - 1), valueAt(table, step)]
  return (step - 1 + (goal - from) / (to - from)) / arcSteps
}

/** A segment laid out in time: its events and a pose for any time within it. */
export type Timeline = Readonly<{ seconds: number; pose: (time: number) => Pose }>

/**
 * Lays a segment out in time: at each waypoint its hold, then its spin, then the move to the next,
 * moves timed by arc length at the segment's speed (or spread over its seconds).
 * @param given - The segment.
 * @returns Its timeline.
 */
export function timeline(given: Segment): Timeline {
  const keys = given.keys
  const point = spline(keys.map((key) => key.at))
  const angle = spline(keyAngles(keys))
  const tables = keys.slice(1).map((_, span) => arcTable(point, span))
  const lengths = tables.map((table) => arcLength(table))
  const total = lengths.reduce((sum, length) => sum + length, 0)
  const moving = given.seconds ?? total / (given.speed ?? defaultSpeed)
  const events: Event[] = keys.flatMap((key, index): Event[] => [
    ...(key.hold > 0 ? [{ kind: 'hold' as const, key: index, seconds: key.hold }] : []),
    ...(key.spin > 0 ? [{ kind: 'spin' as const, key: index, seconds: key.spin }] : []),
    ...(index < lengths.length && total > 0
      ? [{ kind: 'move' as const, key: index, seconds: (moving * valueAt(lengths, index)) / total }]
      : []),
  ])
  const seconds = events.reduce((sum, event) => sum + event.seconds, 0)
  const at = (event: Event, u: number): Pose => {
    const fixed = angle(event.key, 0)
    if (event.kind === 'move') {
      const position = point(event.key, arcU(valueAt(tables, event.key), u))
      const facing = angle(event.key, u)
      return {
        at: [valueAt(position, 0), valueAt(position, 1), valueAt(position, 2)],
        yaw: valueAt(facing, 0),
        pitch: valueAt(facing, 1),
      }
    }
    const turn = event.kind === 'spin' ? 360 * u : 0
    return {
      at: valueAt(keys, event.key).at,
      yaw: valueAt(fixed, 0) + turn,
      pitch: valueAt(fixed, 1),
    }
  }
  return {
    seconds,
    pose: (time) => {
      let start = 0
      for (const event of events) {
        if (time < start + event.seconds) return at(event, (time - start) / event.seconds)
        start += event.seconds
      }
      const end = events.at(-1)
      return end === undefined ? at({ kind: 'hold', key: 0, seconds: 0 }, 0) : at(end, 1)
    },
  }
}

/**
 * Every frame of the walk at fps: for each state (one when the file has none), each segment from
 * its first frame (a cut) to its end, one pose per 1/fps of game time.
 * @param file - The path file's states and segments.
 * @param fps - Frames per second.
 * @returns The frames, numbered from 0.
 */
export function walkFrames(
  file: Readonly<{ states?: readonly unknown[] | undefined; segments: readonly Segment[] }>,
  fps: number,
): WalkFrame[] {
  const frames: WalkFrame[] = []
  const states = file.states?.length ?? 1
  for (let state = 0; state < states; state += 1)
    for (const given of file.segments) {
      const { seconds, pose } = timeline(given)
      const count = Math.floor(seconds * fps + 1e-6) + 1
      for (let step = 0; step < count; step += 1) {
        const now = pose(Math.min(seconds, step / fps))
        const before = frames.at(-1)
        const cut = step === 0
        frames.push({
          ...now,
          index: frames.length,
          time: frames.length / fps,
          state,
          segment: given.name,
          cut,
          still: !cut && before !== undefined && samePose(before, now),
        })
      }
    }
  return frames
}

const samePose = (a: Pose, b: Pose): boolean =>
  a.at.every((value, axis) => Math.abs(value - valueAt(b.at, axis)) < 1e-6) &&
  Math.abs(a.yaw - b.yaw) < 1e-6 &&
  Math.abs(a.pitch - b.pitch) < 1e-6

/**
 * A frame's look direction.
 * @param frame - The frame.
 * @returns The unit direction.
 */
export const frameForward = (frame: Pose): Vec3 => forwardOf(frame.yaw, frame.pitch)
