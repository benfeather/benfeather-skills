// What of a change between two of a walk's frames is only something moving: a block that swayed a
// few pixels between the two runs, or one that the camera's own motion swept across the frame.
// scene walk's run-flicker and blink drop such blocks, as neither is a fault.
import { valueAt } from '../core/narrow.ts'
import { distance, forwardOf } from './camera-aim.ts'
import { cellMean, type Plane } from './walk-blocks.ts'
import type { Pose, WalkFrame } from './walk-path.ts'

/** A frame between its neighbours, with what says how the camera moved over the three. */
export type Moment = Readonly<{
  /** The frame before, the frame, and the frame after. */
  planes: readonly [Plane, Plane, Plane]
  poses: readonly [Pose, Pose, Pose]
  /** The vertical field of view in degrees. */
  fov: number
  /** Per pixel, not 0 where geometry within nearReach covers the frame; null where none does. */
  near: Uint8Array | null
}>

/**
 * How much a block differs between two pictures once what they show may have swayed: how far its
 * pixels are from anything the other picture shows within `reach` pixels of them, or its mean from
 * the other's wherever the block may have moved, whichever is more. The means tell faces that fight
 * in a fine grain, both of them near every pixel, from leaves: a run shows more of one face than
 * the other run does, while leaves that sway only move. It is taken from each picture to the other
 * and the larger given, so a thing only one of them shows still differs, however plain the
 * background it hides.
 * @param pictures - The two pictures.
 * @param block - The block's side in pixels.
 * @param cell - The block.
 * @param reach - The most pixels a thing may have moved along each axis.
 * @returns The difference, 0-255.
 */
export function swayedApart(
  pictures: readonly [Plane, Plane],
  block: number,
  cell: number,
  reach: number,
): number {
  const [first, second] = pictures
  const at = { block, cell, reach }
  return Math.max(
    pixelsApart(first, second, at),
    pixelsApart(second, first, at),
    meansApart(first, second, at),
    meansApart(second, first, at),
  )
}

/** A block, and the most pixels along each axis that it may have moved. */
type Swaying = Readonly<{ block: number; cell: number; reach: number }>

/**
 * The mean, over a block, of how far each pixel is from what another picture shows around it.
 * @param from - The block's picture.
 * @param into - The other.
 * @param at - The block.
 * @param at.block - Its side in pixels.
 * @param at.cell - Its place in the grid.
 * @param at.reach - The most pixels it may have moved.
 * @returns The mean distance.
 */
const pixelsApart = (from: Plane, into: Plane, { block, cell, reach }: Swaying): number =>
  cellMean(from, block, cell, (x, y) =>
    outOfRange(into, valueAt(from.values, y * from.width + x), {
      x: [x - reach, x + reach],
      y: [y - reach, y + reach],
    }),
  )

/**
 * How far a block's mean is outside the range of the means it has in another picture, moved each
 * way there.
 * @param from - The block's picture.
 * @param into - The other.
 * @param at - The block.
 * @param at.block - Its side in pixels.
 * @param at.cell - Its place in the grid.
 * @param at.reach - The most pixels it may have moved.
 * @returns The distance, 0 within the range.
 */
function meansApart(from: Plane, into: Plane, { block, cell, reach }: Swaying): number {
  const side = 2 * reach + 1
  const means = Float32Array.from({ length: side * side }, (_, offset) => {
    const [right, down] = [(offset % side) - reach, Math.floor(offset / side) - reach]
    return cellMean(into, block, cell, (x, y) => {
      const [toX, toY] = [within(x + right, into.width), within(y + down, into.height)]
      return valueAt(into.values, toY * into.width + toX)
    })
  })
  const mean = cellMean(from, block, cell, (x, y) => valueAt(from.values, y * from.width + x))
  return outOfRange({ width: side, height: side, values: means }, mean, {
    x: [0, side],
    y: [0, side],
  })
}

const within = (place: number, size: number): number => Math.min(size - 1, Math.max(0, place))

/** A span of a plane's columns and of its rows, both ends in it. */
type Window = Readonly<Record<'x' | 'y', readonly [number, number]>>

/**
 * How far a value is outside the range of those a window of a plane shows.
 * @param plane - The plane.
 * @param value - The value.
 * @param window - The window; what of it lies outside the plane is left out.
 * @returns The distance, 0 within the range.
 */
function outOfRange(plane: Plane, value: number, window: Window): number {
  let [least, most] = [Infinity, -Infinity]
  const [right, bottom] = [
    Math.min(plane.width - 1, window.x[1]),
    Math.min(plane.height - 1, window.y[1]),
  ]
  for (let y = Math.max(0, window.y[0]); y <= bottom; y += 1)
    for (let x = Math.max(0, window.x[0]); x <= right; x += 1) {
      const shown = valueAt(plane.values, y * plane.width + x)
      least = Math.min(least, shown)
      most = Math.max(most, shown)
    }
  return Math.max(0, least - value, value - most)
}

/**
 * How much of a block's change is left once the camera's motion is accounted for. A pixel's change
 * is the smaller of those to the neighbouring frames, each read where the camera's turn puts what
 * the pixel shows; a frame that does not see that direction says nothing. A pixel that near
 * geometry covers, or whose direction neither neighbour sees, has none.
 * @param moment - The frame between its neighbours.
 * @param block - The block's side in pixels.
 * @param cell - The block.
 * @returns The mean change left, 0-255.
 */
export function unmovedChange(moment: Moment, block: number, cell: number): number {
  const [before, now, after] = moment.planes
  const [from, at, to] = moment.poses
  const looks = [
    { plane: before, seen: turnBetween(at, from, now, moment.fov) },
    { plane: after, seen: turnBetween(at, to, now, moment.fov) },
  ]
  return cellMean(now, block, cell, (x, y) => {
    const pixel = y * now.width + x
    if (moment.near !== null && valueAt(moment.near, pixel) > 0) return 0
    const changes = looks.flatMap(({ plane, seen }) => {
      const place = seen(x, y)
      return place === null ? [] : [outOfRange(plane, valueAt(now.values, pixel), around(place))]
    })
    return changes.length === 0 ? 0 : Math.min(...changes)
  })
}

/** Where a pixel's direction falls in another frame, in its pixels; null where it is out of view. */
type Seen = (x: number, y: number) => readonly [number, number] | null

/**
 * Where what a pixel shows falls in a frame that the camera has turned to, far things being moved
 * by the turn alone.
 * @param from - The pose the pixel is seen from.
 * @param to - The other frame's pose.
 * @param size - The frames' size.
 * @param size.width - Its width.
 * @param size.height - Its height.
 * @param fov - The vertical field of view in degrees.
 * @returns The mapping.
 */
function turnBetween(
  from: Pose,
  to: Pose,
  size: Readonly<{ width: number; height: number }>,
  fov: number,
): Seen {
  const focal = focalLength(size.height, fov)
  const [here, there] = [axesOf(from), axesOf(to)]
  const [middleX, middleY] = [(size.width - 1) / 2, (size.height - 1) / 2]
  return (x, y) => {
    const [right, up] = [(x - middleX) / focal, (middleY - y) / focal]
    const ray = here.forward.map(
      (value, axis) => value + right * valueAt(here.right, axis) + up * valueAt(here.up, axis),
    )
    const depth = dot(ray, there.forward)
    if (depth <= 0) return null
    const toX = middleX + (focal * dot(ray, there.right)) / depth
    const toY = middleY - (focal * dot(ray, there.up)) / depth
    const inside =
      toX >= -onPixel &&
      toY >= -onPixel &&
      toX <= size.width - 1 + onPixel &&
      toY <= size.height - 1 + onPixel
    return inside ? [toX, toY] : null
  }
}

type Axes = Readonly<Record<'right' | 'up' | 'forward', readonly number[]>>

/**
 * An upright camera's axes in the world.
 * @param pose - Its pose.
 * @returns The unit axes.
 */
function axesOf(pose: Pose): Axes {
  const [right, up] = [forwardOf(pose.yaw - 90, 0), forwardOf(pose.yaw, pose.pitch + 90)]
  return { right, up, forward: forwardOf(pose.yaw, pose.pitch) }
}

const dot = (a: readonly number[], b: readonly number[]): number =>
  a.reduce((sum, value, axis) => sum + value * valueAt(b, axis), 0)

const focalLength = (height: number, fov: number): number =>
  height / 2 / Math.tan((fov * Math.PI) / 360)

/** A place within this of a pixel's middle, in pixels, is on it. */
const onPixel = 1e-6

/**
 * The pixels around a place that falls between them: one where it is on a pixel. Where an edge
 * between them falls can't be told, so a change must be outside their whole range.
 * @param place - The place, in pixels.
 * @returns The window.
 */
const around = (place: readonly [number, number]): Window => ({
  x: [Math.floor(place[0] + onPixel), Math.ceil(place[0] - onPixel)],
  y: [Math.floor(place[1] + onPixel), Math.ceil(place[1] - onPixel)],
})

/**
 * How near geometry must be, in metres, for the camera's own step into or out of each frame to
 * sweep it `sweep` pixels or more: ahead of the lens to the frame's edge, or sideways past it.
 * @param frames - The walk's frames.
 * @param lens - The frame's size in those pixels, and the vertical field of view in degrees.
 * @param lens.width - Its width.
 * @param lens.height - Its height.
 * @param lens.fov - The field of view.
 * @param sweep - The pixels.
 * @returns Each frame's distance, 0 where the camera does not move.
 */
export function nearReach(
  frames: readonly WalkFrame[],
  lens: Readonly<{ width: number; height: number; fov: number }>,
  sweep: number,
): number[] {
  const scale = Math.max(lens.width / 2, focalLength(lens.height, lens.fov)) / sweep
  return frames.map(
    (frame, index) =>
      scale * Math.max(step(frames[index - 1], frame), step(frame, frames[index + 1])),
  )
}

/**
 * The metres the camera moves from one frame to the next.
 * @param from - The frame.
 * @param to - The next.
 * @returns The metres, 0 past either end of the walk or where the camera jumps.
 */
const step = (from: WalkFrame | undefined, to: WalkFrame | undefined): number =>
  from === undefined || to === undefined || to.cut ? 0 : distance(from.at, to.at)
