// A path file's frames: constant speed along the spline, holds and spins at a waypoint, looks at a
// target, a cut at each segment and state, and sampling by stride.
import { describe, expect, it } from 'vitest'

import { anglesOf, distance, forwardOf, towards } from '../../src/scene/camera-aim.ts'
import { pathFile, walkFrames, type Segment } from '../../src/scene/walk-path.ts'
import { sampleFrames, strideTurn } from '../../src/scene/walk-sampling.ts'

/**
 * One segment, read as a path file reads it.
 * @param given - The segment's JSON.
 * @returns The segment.
 */
function segment(given: unknown): Segment {
  const [read] = pathFile.parse({ scene: 'res://main.tscn', segments: [given] }).segments
  if (read === undefined) throw new Error('the path file lost its segment')
  return read
}

const bend = segment({
  name: 'bend',
  speed: 4,
  keys: [
    { at: [0, 1, 0], yaw: 0 },
    { at: [0, 1, -10], yaw: 90 },
    { at: [10, 1, -10], look: [20, 1, -10] },
  ],
})

describe('walkFrames', () => {
  it('moves at an even pace along the spline and passes every waypoint', () => {
    const frames = walkFrames({ segments: [bend] }, 30)
    const steps = frames
      .slice(1)
      .map((frame, index) => distance(frames[index]?.at ?? frame.at, frame.at))
    expect(Math.max(...steps)).toBeLessThan(Math.min(...steps.slice(0, -1)) * 1.25)
    for (const key of bend.keys)
      expect(Math.min(...frames.map((frame) => distance(frame.at, key.at)))).toBeLessThan(0.2)
  })

  it("ends looking at the last waypoint's target", () => {
    const last = walkFrames({ segments: [bend] }, 30).at(-1)
    const wanted = anglesOf(towards([10, 1, -10], [20, 1, -10]))
    expect(Math.abs((((((last?.yaw ?? 0) - wanted.yaw) % 360) + 540) % 360) - 180)).toBeLessThan(
      0.5,
    )
  })

  it('holds still, then turns a full circle in place, at a waypoint that asks', () => {
    const stay = segment({ name: 'stay', keys: [{ at: [1, 2, 3], yaw: 10, hold: 1, spin: 2 }] })
    const frames = walkFrames({ segments: [stay] }, 10)
    expect(frames.every((frame) => distance(frame.at, [1, 2, 3]) < 1e-9)).toBe(true)
    expect(frames.slice(1, 10).every((frame) => frame.still)).toBe(true)
    const turned = (frames.at(-1)?.yaw ?? 0) - (frames[0]?.yaw ?? 0)
    expect(turned).toBeCloseTo(360, 0)
  })

  it('cuts at the start of each segment under each state', () => {
    const short = segment({
      name: 'short',
      seconds: 0.5,
      keys: [{ at: [0, 0, 0] }, { at: [1, 0, 0] }],
    })
    const frames = walkFrames({ states: [{}, {}], segments: [short, short] }, 10)
    expect(frames.filter((frame) => frame.cut)).toHaveLength(4)
    expect(new Set(frames.map((frame) => frame.state))).toEqual(new Set([0, 1]))
    expect(frames.every((frame, index) => frame.index === index)).toBe(true)
  })

  it('keeps its yaw on a straight climb, and stands at a lone or repeated waypoint', () => {
    const climb = segment({ name: 'climb', keys: [{ at: [0, 0, 0] }, { at: [0, 6, 0] }] })
    expect(walkFrames({ segments: [climb] }, 10).every((frame) => frame.yaw === 0)).toBe(true)
    const lone = segment({ name: 'lone', keys: [{ at: [1, 1, 1], hold: 1 }] })
    const stood = walkFrames({ segments: [lone] }, 10)
    expect(stood.slice(1).every((frame) => frame.still)).toBe(true)
    const twice = segment({ name: 'twice', keys: [{ at: [1, 1, 1] }, { at: [1, 1, 1] }] })
    expect(walkFrames({ segments: [twice] }, 10).map((frame) => frame.at)).toEqual([[1, 1, 1]])
  })

  it('refuses a waypoint with both a look and a yaw', () => {
    expect(() =>
      segment({ name: 'both', keys: [{ at: [0, 0, 0], look: [1, 0, 0], yaw: 0 }] }),
    ).toThrow(/look or yaw/u)
  })
})

describe('sampleFrames', () => {
  it('samples each cut, then a frame each stride moved or turn turned', () => {
    const frames = walkFrames({ segments: [bend, bend] }, 30)
    const picked = sampleFrames(frames, { stride: 2 })
    for (const frame of frames.filter((each) => each.cut)) expect(picked).toContain(frame.index)
    for (const [index, at] of picked.slice(1).entries()) {
      const [a, b] = [frames[picked[index] ?? 0], frames[at]]
      if (a === undefined || b === undefined || b.cut) continue
      const turned = Math.abs(b.yaw - a.yaw) + Math.abs(b.pitch - a.pitch)
      expect(distance(a.at, b.at) >= 2 || turned >= strideTurn).toBe(true)
    }
    expect(picked.length).toBeLessThan(frames.length / 4)
  })

  it('samples every Nth frame from each cut', () => {
    const frames = walkFrames({ segments: [bend] }, 30)
    const picked = sampleFrames(frames, { every: 5 })
    expect(picked.slice(1).every((at, index) => at - (picked[index] ?? 0) === 5)).toBe(true)
  })
})

describe('camera aim', () => {
  it('turns yaw and pitch into a direction and back', () => {
    const { yaw, pitch } = anglesOf(forwardOf(-120, 25))
    expect(yaw).toBeCloseTo(-120, 6)
    expect(pitch).toBeCloseTo(25, 6)
    expect(forwardOf(90, 0)[0]).toBeCloseTo(-1, 6)
  })
})
