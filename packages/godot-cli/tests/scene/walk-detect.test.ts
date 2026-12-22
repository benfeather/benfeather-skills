// scene walk's detectors on synthetic frames: each flags what it is for and stays quiet on what
// commonly looks like it (camera motion, a floor's horizontal streaks, the sky above the horizon).
import { describe, expect, it } from 'vitest'

import { differenceGrid, rowElevations, type Plane } from '../../src/scene/walk-blocks.ts'
import type { Moment } from '../../src/scene/walk-motion.ts'
import type { Pose } from '../../src/scene/walk-path.ts'
import {
  blink,
  defaultTuning,
  motionBlock,
  runFlicker,
  still,
  tuningOf,
} from '../../src/scene/walk-detect.ts'
import { holes, stretch } from '../../src/scene/walk-surface.ts'

const size = { width: 160, height: 96 }

const plane = (value: (x: number, y: number) => number, shape = size): Plane => {
  const values = new Float32Array(shape.width * shape.height)
  for (let y = 0; y < shape.height; y += 1)
    for (let x = 0; x < shape.width; x += 1) values[y * shape.width + x] = value(x, y)
  return { ...shape, values }
}

/**
 * A plane's value at a pixel.
 * @param of - The plane.
 * @param x - The pixel's column.
 * @param y - Its row.
 * @returns The value.
 */
const valueOf = (of: Plane, x: number, y: number): number => of.values[y * of.width + x] ?? 0

/**
 * A textured scene, panned `shift` pixels to the left.
 * @param shift - Pixels panned.
 * @returns Its plane.
 */
const scene = (shift: number) =>
  plane((x, y) => 128 + 60 * Math.sin((x + shift) / 3) * Math.cos(y / 5))

const flash = (base: Plane): Plane => ({
  ...base,
  values: base.values.map((value, pixel) =>
    pixel % size.width < 40 ? Math.min(255, value + 80) : value,
  ),
})

const facing = (yaw: number): Pose => ({ at: [0, 0, 0], yaw, pitch: 0 })

/**
 * What blink finds in the middle of three frames.
 * @param planes - The frames.
 * @param camera - How the camera moved.
 * @param camera.yaws - Its yaw at each frame; still unless given.
 * @param camera.near - The near geometry's mask.
 * @returns Its finding.
 */
const blinkOf = (
  planes: Moment['planes'],
  {
    yaws = [0, 0, 0],
    near = null,
  }: { yaws?: [number, number, number]; near?: Uint8Array | null } = {},
) => {
  const poses = [facing(yaws[0]), facing(yaws[1]), facing(yaws[2])] as const
  return blink({ planes, poses, fov: 60, near }, defaultTuning)
}

/**
 * A night seen from one spot: lamps 3 degrees wide, lit at the given bearings.
 * @param yaw - The camera's yaw in degrees, positive turning left.
 * @param lamps - Each lamp's bearing, in the same degrees.
 * @returns The frame, at a 60 degree vertical field of view.
 */
const night = (yaw: number, lamps: readonly number[]): Plane => {
  const focal = size.height / 2 / Math.tan(Math.PI / 6)
  return plane((x, y) => {
    const bearing = yaw - (Math.atan((x + 0.5 - size.width / 2) / focal) * 180) / Math.PI
    const lit = lamps.some((lamp) => Math.abs(lamp - bearing) < 1.5) && y > 20 && y < 70
    return lit ? 220 : 4
  })
}

/**
 * Foliage: leaves a few pixels apart, each swayed to a side of its own.
 * @param sway - Pixels swayed, at most.
 * @returns Its plane.
 */
const leaves = (sway: number) =>
  plane((x, y) => ((x + Math.round(sway * Math.sin(y / 3)) + 2 * (y % 7)) % 9 < 4 ? 40 : 160))

/**
 * Whether a pole 6 pixels wide covers a column.
 * @param x - The column.
 * @returns Whether it does.
 */
const pole = (x: number) => x >= 80 && x < 86

describe('temporal detectors', () => {
  it('blink flags a one-frame flash and not a steady pan', () => {
    expect(blinkOf([scene(0), flash(scene(1)), scene(2)])?.kind).toBe('blink')
    expect(blinkOf([scene(0), scene(4), scene(8)])).toBeNull()
  })

  it('run-flicker flags a frame that differs between runs, and not one that matches', () => {
    expect(runFlicker(scene(0), flash(scene(0)), defaultTuning)?.region.x0).toBe(0)
    expect(runFlicker(scene(0), scene(0), defaultTuning)).toBeNull()
  })

  it('run-flicker lets foliage pass that swayed differently, and flags what one run lacks', () => {
    expect(runFlicker(leaves(0), leaves(3), { ...defaultTuning, runSway: 0 })).not.toBeNull()
    expect(runFlicker(leaves(0), leaves(3), defaultTuning)).toBeNull()
    const calm = leaves(0)
    const beam = plane((x, y) => (x >= 60 && x < 90 ? 100 : valueOf(calm, x, y)))
    expect(runFlicker(calm, beam, defaultTuning)).not.toBeNull()
    expect(runFlicker(beam, calm, defaultTuning)).not.toBeNull()
  })

  it('run-flicker flags faces fighting over the same pixels, however like foliage their grain', () => {
    // Each run shows more of one face than of the other.
    const fight = (share: number) =>
      plane((x, y) => ((x * 7919 + y * 104_729) % 101 < share ? 40 : 200))
    expect(runFlicker(fight(3), fight(60), defaultTuning)).not.toBeNull()
    // Both shades within a few pixels everywhere, in both runs, but not as much of each.
    expect(runFlicker(fight(25), fight(75), defaultTuning)).not.toBeNull()
  })

  it("blink lets a lamp pass that a turn carries over the frame's edge, entering or leaving", () => {
    const turn = [0, 14, 28] as const
    // The frame's edge is 45 degrees off its middle: this lamp is in view only at the middle yaw
    // and one beside it.
    for (const [lamp, yaws] of [
      [57, turn],
      [57, turn.toReversed()],
    ] as const) {
      const [a = 0, b = 0, c = 0] = yaws
      const frames = [night(a, [lamp]), night(b, [lamp]), night(c, [lamp])] as const
      expect(blinkOf(frames)?.kind).toBe('blink')
      expect(blinkOf(frames, { yaws: [a, b, c] })).toBeNull()
    }
  })

  it('blink judges nothing that neither frame beside it sees', () => {
    const frames = [night(0, []), night(180, [180]), night(360, [])] as const
    expect(blinkOf(frames)?.kind).toBe('blink')
    expect(blinkOf(frames, { yaws: [0, 180, 360] })).toBeNull()
  })

  it('blink flags a lamp that lights for one frame while the camera turns', () => {
    const frames = [night(0, []), night(14, [20]), night(28, [])] as const
    expect(blinkOf(frames, { yaws: [0, 14, 28] })?.kind).toBe('blink')
  })

  it('blink lets a near pole pass that the lens sweeps by, and flags the same pole far off', () => {
    const beach = scene(0)
    const shown = plane((x, y) => (pole(x) ? 30 : valueOf(beach, x, y)))
    const frames = [beach, shown, beach] as const
    const near = Uint8Array.from(shown.values, (_, pixel) => (pole(pixel % size.width) ? 255 : 0))
    expect(blinkOf(frames)?.kind).toBe('blink')
    expect(blinkOf(frames, { near })).toBeNull()
  })

  it('still flags change while the camera holds, and not an unchanged frame', () => {
    expect(
      still(differenceGrid(scene(0), flash(scene(0)), motionBlock), defaultTuning),
    ).not.toBeNull()
    expect(still(differenceGrid(scene(0), scene(0), motionBlock), defaultTuning)).toBeNull()
  })
})

describe('holes', () => {
  const level = rowElevations(0, 60, size.height)
  const lit = plane(() => 120)
  const gap = (rows: (y: number) => boolean) => {
    const alpha = new Uint8Array(size.width * size.height).fill(255)
    for (let pixel = 0; pixel < alpha.length; pixel += 1)
      if (pixel % size.width < 60 && rows(Math.floor(pixel / size.width))) alpha[pixel] = 0
    return { ...size, alpha }
  }

  it('flags missing geometry below the horizon, not the sky above it', () => {
    const below = holes(
      lit,
      gap((y) => y > 70),
      level,
      defaultTuning,
    )
    expect(below.map((each) => each.kind)).toContain('hole')
    expect(
      holes(
        lit,
        gap((y) => y < 40),
        level,
        defaultTuning,
      ),
    ).toEqual([])
  })

  it('flags geometry drawn black below the horizon', () => {
    const dark = plane((_, y) => (y > 60 ? 0 : 120))
    expect(
      holes(
        dark,
        gap(() => false),
        level,
        defaultTuning,
      ).map((each) => each.kind),
    ).toEqual(['black'])
  })

  it("counts a row as below the horizon by the camera's pitch", () => {
    const down = rowElevations(-30, 60, size.height)
    expect(Math.max(...down)).toBeLessThan(Math.max(...level))
    expect(level[0]).toBeGreaterThan(0)
    expect(level.at(-1)).toBeLessThan(0)
  })
})

describe('stretch', () => {
  const detail = { width: 192, height: 128 }

  it("flags fields of vertical streaks, as a cliff's stretched texture draws", () => {
    const streaks = plane((x) => 128 + 70 * Math.sin(x / 1.5), detail)
    expect(stretch(streaks, defaultTuning)?.kind).toBe('stretch')
  })

  it('ignores horizontal streaks, as a floor foreshortens, and texture running every way', () => {
    expect(
      stretch(
        plane((_, y) => 128 + 70 * Math.sin(y / 1.5), detail),
        defaultTuning,
      ),
    ).toBeNull()
    const noise = plane((x, y) => 128 + 50 * Math.sin(x / 2) + 50 * Math.sin(y / 2.3), detail)
    expect(stretch(noise, defaultTuning)).toBeNull()
  })
})

describe('tuningOf', () => {
  it('overrides a threshold by name and refuses one it does not know', () => {
    expect(tuningOf(['holeMargin=5']).holeMargin).toBe(5)
    expect(() => tuningOf(['holes=5'])).toThrow(/KEY=NUMBER/u)
    expect(() => tuningOf(['holeMargin=wide'])).toThrow(/KEY=NUMBER/u)
    expect(() => tuningOf(['holeMargin'])).toThrow(/KEY=NUMBER/u)
  })
})
