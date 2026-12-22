// scene bench compare: a difference counts only when it stands clear of the runs' own spread.
import { expect, it } from 'vitest'

import { benchFile } from '../../src/bench/bench-file.ts'
import { compareBenches } from '../../src/bench/compare.ts'
import { execute } from '../../src/core/operations.ts'
import type { Values } from '../../src/bench/measure.ts'
import { reportOf, type Report } from '../../src/bench/report.ts'
import { useFixtures } from '../support/fixtures.ts'
import { played, valuesOf } from './played.ts'

const fixtures = useFixtures()

type Runs = readonly Partial<Values>[]

/**
 * A report whose one segment came out as `runs` in each run.
 * @param runs - Each run's values.
 * @param file - What the bench file has besides its scene and segment.
 * @returns The report.
 */
function reported(runs: Runs, file: Readonly<Record<string, unknown>> = {}): Report {
  const hall = { name: 'hall', keys: [{ at: [0, 0, 0], hold: 1 }] }
  const parsed = benchFile.parse({ scene: 'res://main.tscn', segments: [hall], ...file })
  return reportOf(
    { file: parsed, size: [1920, 1080], clips: ['hall'] },
    runs.map((run) => ({
      ...played([]),
      clips: [{ frames: 100, values: valuesOf(run), hitches: [], log: [] }],
    })),
  )
}
const means = (...values: number[]): Runs => values.map((mean_ms) => ({ mean_ms }))
const compared = (before: Runs, after: Runs) => compareBenches(reported(before), reported(after))

it.each([
  ['the runs overlap', means(8, 9, 10, 11), means(6, 7, 8, 8.5)],
  // Apart, but by less than one side's runs differ among themselves.
  ['one side is noisier than the difference', means(8, 8.1, 8.2, 8.3), means(8.4, 8.5, 9, 12)],
  [
    'the difference is a fraction of a millisecond',
    means(1, 1, 1, 1),
    means(1.05, 1.05, 1.05, 1.05),
  ],
])('a difference is noise when %s', (_why, before, after) => {
  const { result, changed } = compared(before, after)
  expect(result).toMatch(/^unchanged/u)
  expect(changed).toEqual([])
})

it('a difference that stands clear of the noise is a change, for better or worse', () => {
  const [slow, fast] = [means(10, 10.1, 10.2, 10.1), means(8, 8.1, 8.2, 8.1)]
  const better = compared(slow, fast)
  expect(better.result).toMatch(/^1 better, 0 worse/u)
  expect(better.changed).toEqual(['hall mean_ms: 10.1 (10-10.2) -> 8.1 (8-8.2), better by 19.8%'])
  expect(compared(fast, slow).result).toMatch(/^0 better, 1 worse/u)
})

it('a count that never moves within a side changes by one, from nothing too', () => {
  const errors = (count: number): Runs => [1, 2, 3, 4].map(() => ({ errors: count }))
  expect(compared(errors(0), errors(1)).changed).toEqual(['hall errors: 0 -> 1, worse'])
})

it('a number a side could not measure is named, and is no change', () => {
  const gpu = (gpu_ms: number | null): Runs => [1, 2, 3, 4].map(() => ({ gpu_ms }))
  const { changed, unmeasured } = compared(gpu(null), gpu(50))
  expect(changed).toEqual([])
  expect(unmeasured).toEqual(['hall gpu_ms: not measured -> 50'])
  expect(compared(gpu(null), gpu(null)).unmeasured).toEqual(['gpu_ms, on both sides'])
})

it("the targets are the later bench's", () => {
  const after = reported(means(8, 8, 8, 8), { targets: { mean_ms: 5 } })
  const { targets, result } = compareBenches(reported(means(8, 8, 8, 8)), after)
  expect(result).toContain('targets fail: 0 of 1 targets met')
  expect(targets).toEqual(['hall mean_ms <= 5: missed (8)'])
})

it('two benches that did not play the same thing are refused, naming what differs', () => {
  const [before, after] = [reported(means(1, 1, 1, 1)), reported(means(1, 1, 1, 1), { fov: 60 })]
  expect(() => compareBenches(before, after)).toThrow(/differ in fov \(75 and 60\)/u)
})

it('too few runs to tell a change from noise are refused', () => {
  expect(() => compared(means(9, 9, 9), means(5, 5, 5, 5))).toThrow(/at least 4 runs/u)
})

it('a machine far busier for one side is said, as its runs all agree on the slower time', () => {
  const quiet = reported(means(8, 8, 8, 8))
  const busy = { ...reported(means(9, 9, 9, 9)), load: [7, 8, 8, 7] }
  expect(compareBenches(quiet, busy).notes.join(' ')).toMatch(/busier after/u)
  expect(compareBenches(busy, quiet).notes.join(' ')).toMatch(/busier before/u)
})

it('another renderer is allowed, and said', () => {
  const before = reported(means(1, 1, 1, 1))
  const after = { ...before, renderer: 'metal mobile on Apple; asked for gpu' }
  expect(compareBenches(before, after).notes).toEqual([
    `The renderer differs: ${before.renderer} -> ${after.renderer}.`,
  ])
  expect(compareBenches(before, before).notes).toEqual([])
})

it('the command reads the two report files', async () => {
  const f = fixtures({
    'project.godot': 'config_version=5\n',
    'before.json': JSON.stringify(reported(means(8, 8, 8, 8))),
    'after.json': JSON.stringify(reported(means(5, 5, 5, 5))),
  })
  const given = { before: 'before.json', after: 'after.json' }
  const { data } = await execute('scene bench compare', given, f.ws.root)
  expect(data).toMatchObject({ changed: ['hall mean_ms: 8 -> 5, better by 37.5%'] })
})
