// The bench's statistics, away from the engine: one run's frames to numbers, and several runs to
// a median with its spread.
import { expect, it } from 'vitest'

import { measureClip, mergeRuns, type RawClip } from '../../src/bench/measure.ts'

/**
 * A clip as gd/bench.gd writes it, times in microseconds.
 * @param frames - Each frame's whole time.
 * @param more - What else differs.
 * @returns The clip.
 */
const clip = (frames: readonly number[], more: Partial<RawClip> = {}): RawClip => ({
  frames: [...frames],
  process: frames.map(() => 1000),
  physics: frames.map(() => 0),
  draw: frames.map(() => 2000),
  render_cpu_ms: 0.5,
  gpu_ms: 1.5,
  draw_calls: 12,
  objects: 10,
  primitives: 100,
  pipelines: 0,
  log: [],
  ...more,
})

it('a percentile is the frame that share of the frames is no slower than', () => {
  const frames = Array.from({ length: 200 }, (_, index) => (index + 1) * 100).toReversed()
  const { values } = measureClip(clip(frames), [])
  expect(values).toMatchObject({ mean_ms: 10.05, p95_ms: 19, p99_ms: 19.8, max_ms: 20 })
})

it('a hitch says when it came and which part of the frame was slow', () => {
  const given = clip([10_000, 40_000, 60_000, 10_000], { process: [1000, 1000, 55_000, 1000] })
  const { values, hitches } = measureClip(given, [])
  expect(values).toMatchObject({ over_33: 2, over_50: 1 })
  expect(hitches[0]).toEqual({ at_s: 0.05, ms: 60, process_ms: 55, physics_ms: 0, draw_ms: 2 })
  expect(hitches[1]?.at_s).toBe(0.01)
})

it('a GPU that gives no time is not measured, never 0', () => {
  expect(measureClip(clip([1000], { gpu_ms: 0 }), []).values.gpu_ms).toBeNull()
  expect(measureClip(clip([1000]), []).values.gpu_ms).toBe(1.5)
})

it('errors and warnings are counted, less the errors the project knows about', () => {
  const log = [
    { line: 'ERROR: lost', count: 3 },
    { line: 'SCRIPT ERROR: null', count: 1 },
    { line: 'WARNING: old', count: 2 },
    { line: 'ERROR: expected', count: 9 },
  ]
  const measured = measureClip(clip([1000], { log }), [{ line: 'ERROR: expected', reason: 'x' }])
  expect(measured.values).toMatchObject({ errors: 4, warnings: 2 })
  expect(measured.log.map((each) => each.line)).not.toContain('ERROR: expected')
})

it("several runs give the median, beside every run's value", () => {
  const run = (ms: number) => measureClip(clip([ms * 1000]), []).values
  expect(mergeRuns([run(9), run(5), run(6)]).mean_ms).toEqual({ median: 6, runs: [9, 5, 6] })
  expect(mergeRuns([run(4), run(5)]).mean_ms?.median).toBe(4.5)
})

it('a number any run could not measure is not measured', () => {
  const [measured, not] = [clip([1000]), clip([1000], { gpu_ms: 0 })].map(
    (each) => measureClip(each, []).values,
  )
  if (measured === undefined || not === undefined) throw new Error('two runs')
  expect(mergeRuns([measured, not]).gpu_ms).toBeNull()
})
