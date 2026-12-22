// The bench file, and the clips it plays: each segment under each state.
import { expect, it } from 'vitest'

import { benchFile, clipsOf } from '../../src/bench/bench-file.ts'

const hall = {
  name: 'hall',
  seconds: 1,
  keys: [{ at: [0, 1, 0] }, { at: [0, 1, -6] }],
}
const yard = { name: 'yard', keys: [{ at: [9, 1, 0], hold: 0.5 }] }
const parsed = (more: Readonly<Record<string, unknown>> = {}) =>
  benchFile.parse({ scene: 'res://main.tscn', segments: [hall, yard], ...more })

it("a scene walk's path file is a bench file, and its segments run from first key to last", () => {
  const [first, second] = clipsOf(parsed())
  expect([first?.name, second?.name]).toEqual(['hall', 'yard'])
  expect(first?.poses.at(0)?.p).toEqual([0, 1, 0])
  expect(first?.poses.at(-1)?.p[2]).toBeCloseTo(-6)
  expect(first?.poses.at(0)?.f[2]).toBeCloseTo(-1)
})

it('every segment plays under every state, a state at a time', () => {
  const clips = clipsOf(parsed({ states: [{ name: 'noon', time: 12 }, { name: 'night' }] }))
  expect(clips.map((clip) => [clip.name, clip.state])).toEqual([
    ['noon/hall', 0],
    ['noon/yard', 0],
    ['night/hall', 1],
    ['night/yard', 1],
  ])
})

it.each([
  ['a target on no metric', { targets: { fps: 60 } }, /fps/u],
  ['two segments of one name', { segments: [yard, yard] }, /a name of its own/u],
])('a bench file with %s is refused', (_what, more, why) => {
  expect(() => parsed(more)).toThrow(why)
})
