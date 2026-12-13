// How scene views and scene walk aim godot-cli's camera: a look direction from a target point or
// from yaw and pitch, and back. Yaw is in degrees from -z (north), positive turning left as Godot's
// rotation.y does; pitch is in degrees above the horizon.

/** A point or direction in the scene's world, x, y, z. */
export type Vec3 = readonly [number, number, number]

const radians = Math.PI / 180

/**
 * The unit direction a camera at yaw and pitch looks along.
 * @param yaw - Degrees from -z, positive turning left.
 * @param pitch - Degrees above the horizon.
 * @returns The unit direction.
 */
export function forwardOf(yaw: number, pitch: number): Vec3 {
  const level = Math.cos(pitch * radians)
  return [
    -Math.sin(yaw * radians) * level,
    Math.sin(pitch * radians),
    -Math.cos(yaw * radians) * level,
  ]
}

/**
 * The yaw and pitch, in degrees, of a direction; a vertical one has yaw 0.
 * @param forward - The direction, of any length but zero.
 * @returns Its yaw and pitch.
 */
export function anglesOf(forward: Vec3): { yaw: number; pitch: number } {
  const [x, y, z] = forward
  const level = Math.hypot(x, z)
  const yaw = level < 1e-9 ? 0 : Math.atan2(-x, -z) / radians
  return { yaw, pitch: Math.atan2(y, level) / radians }
}

/**
 * The direction from one point to another, unnormalised.
 * @param from - Where the camera is.
 * @param to - What it looks at.
 * @returns to - from.
 */
export const towards = (from: Vec3, to: Vec3): Vec3 => [
  to[0] - from[0],
  to[1] - from[1],
  to[2] - from[2],
]

/**
 * The distance between two points.
 * @param a - One point.
 * @param b - The other.
 * @returns Their distance.
 */
export const distance = (a: Vec3, b: Vec3): number => Math.hypot(...towards(a, b))
