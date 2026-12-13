// scene walk's detectors on synthetic frames: each flags what it is for and stays quiet on what
// commonly looks like it (camera motion, a floor's horizontal streaks, the sky above the horizon).
import { describe, expect, it } from 'vitest'

import { differenceGrid, rowElevations, type Plane } from '../../src/scene/walk-blocks.ts'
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

const blinkOf = (frames: readonly [Plane, Plane, Plane]) =>
  blink(
    {
      before: differenceGrid(frames[0], frames[1], motionBlock),
      after: differenceGrid(frames[1], frames[2], motionBlock),
      across: differenceGrid(frames[0], frames[2], motionBlock),
    },
    defaultTuning,
  )

describe('temporal detectors', () => {
  it('blink flags a one-frame flash and not a steady pan', () => {
    expect(blinkOf([scene(0), flash(scene(1)), scene(2)])?.kind).toBe('blink')
    expect(blinkOf([scene(0), scene(4), scene(8)])).toBeNull()
  })

  it('run-flicker flags a frame that differs between runs, and not one that matches', () => {
    expect(runFlicker(scene(0), flash(scene(0)), defaultTuning)?.region.x0).toBe(0)
    expect(runFlicker(scene(0), scene(0), defaultTuning)).toBeNull()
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
