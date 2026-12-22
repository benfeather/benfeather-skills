// scene walk's flags from its streams, without the engine: change during a hold grouped at its
// peak, a repeat that differs, and how the result lists them.
import { describe, expect, it } from 'vitest'

import { defaultTuning } from '../../src/scene/walk-detect.ts'
import type { WalkFrame } from '../../src/scene/walk-path.ts'
import {
  findAll,
  flagLines,
  groupFlags,
  nearGeometry,
  type Flag,
} from '../../src/scene/walk-report.ts'
import { runsText } from '../../src/scene/walk-run.ts'
import { sparseReader, type FrameReader, type SparseReader } from '../../src/scene/walk-streams.ts'

// A walk of six frames at 128x96: a cut, then the camera holding still while the scene brightens.
const size = [128, 96] as const
const [width, height] = [size[0] / 4, size[1] / 4]
const brighten = [0, 0, 0, 100, 40, 40]

const frames: WalkFrame[] = brighten.map((_, index) => ({
  at: [0, 1, 0],
  yaw: 0,
  pitch: 0,
  index,
  time: index / 10,
  state: 0,
  segment: 'hold',
  cut: index === 0,
  still: index > 0,
}))

/**
 * The frames' motion stream: a texture, each frame brightened by its `lift`.
 * @param lifts - Each frame's lift.
 * @returns The stream.
 */
function motion(lifts: readonly number[]): Buffer {
  const bytes: number[] = []
  for (const lift of lifts)
    for (let pixel = 0; pixel < width * height; pixel += 1) {
      const level = 128 + 60 * Math.sin((pixel % width) / 3) + lift
      bytes.push(...Array.from({ length: 3 }, () => Math.min(255, Math.round(level))))
    }
  return Buffer.from(bytes)
}

const read =
  (stream: Buffer): FrameReader =>
  (index, bytes) =>
    stream.subarray(index * bytes, (index + 1) * bytes)
const streams = {
  motion: read(motion(brighten)),
  detail: read(Buffer.alloc(size[0] * size[1] * 0.75, 128)),
  mask: read(Buffer.alloc(width * height * 4, 255)),
  near: () => null,
}
const walk = { frames, sampled: [0], size, fov: 75 }

describe('scene walk flags', () => {
  it('groups change during a hold into one flag at its peak, and flags a repeat that differs', () => {
    // The repeat holds only the two frames that differ, 1 and 2.
    const repeat = sparseReader(read(motion([30, 80])), [1, 2])
    const flags = groupFlags(findAll(walk, { ...streams, repeat }, defaultTuning), frames)
    const still = flags.filter((flag) => flag.kind === 'still')
    expect(still).toHaveLength(1)
    expect(still[0]?.peak).toBe(3)
    const flicker = flags.filter((flag) => flag.kind === 'run-flicker')
    expect(flicker.map(({ first, last, peak }) => [first, last, peak])).toEqual([[1, 2, 2]])
    const firsts = flags.map((flag) => flag.first)
    expect(firsts).toEqual(firsts.toSorted((a, b) => a - b))
  })

  it('checks no run-flicker without a repeat', () => {
    const flags = groupFlags(findAll(walk, { ...streams, repeat: null }, defaultTuning), frames)
    expect(flags.map((flag) => flag.kind)).not.toContain('run-flicker')
  })

  it('leaves out of a blink the pixels its near mask covers', () => {
    // One frame flashes.
    const flashed = { ...streams, repeat: null, motion: read(motion([0, 0, 60, 0, 0, 0])) }
    const kinds = (near: SparseReader) =>
      findAll(walk, { ...flashed, near }, defaultTuning).map(({ finding }) => finding.kind)
    expect(kinds(() => null)).toContain('blink')
    expect(kinds(() => Buffer.alloc(width * height * 4, 255))).not.toContain('blink')
  })

  it('counts more geometry as near the faster the camera moves, and none while it stands', () => {
    // Two segments: standing, then 1 m, then 3 m; the camera jumps between them.
    const places = [0, 0, 1, 4, 50, 50]
    const moved = frames.map((frame, index): WalkFrame =>
      Object.assign({}, frame, { at: [places[index] ?? 0, 1, 0], cut: index === 0 || index === 4 }),
    )
    const near = nearGeometry({ ...walk, frames: moved }, defaultTuning)
    const [first = 0, slow = 0, fast = 0, last = 0] = near
    expect(first).toBe(0)
    expect(slow).toBeGreaterThan(0)
    expect(fast).toBeGreaterThan(slow)
    expect(last).toBe(fast)
    expect(near.slice(4)).toEqual([0, 0])
  })

  it("lists flags up to the result's limit, warning of the rest, and says none for none", () => {
    expect(flagLines([])).toEqual({ flags: ['none'] })
    const flag: Flag = {
      kind: 'blink',
      first: 3,
      last: 3,
      peak: 3,
      score: 20,
      region: 'x 0-10% y 0-10%',
      state: 0,
      segment: 'hold',
      time: 0.3,
      at: [0, 1, 0],
      yaw: 0,
      pitch: 0,
    }
    expect(flagLines([flag]).warning).toBeUndefined()
    const many = flagLines(Array.from({ length: 40 }, () => flag))
    expect(many.flags.length).toBeLessThan(40)
    expect(many.warning).toContain('40 flags')
  })

  it('names how the runs compare', () => {
    expect(runsText(null)).toContain('one run')
    expect(runsText({ late: 0 })).toBe('two runs, aligned')
    expect(runsText({ late: 12 })).toContain('NOT aligned')
  })
})
