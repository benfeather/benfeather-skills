// Targets: a metric passes or fails only when every run agrees.
import { expect, it } from 'vitest'

import { mergeRuns, type Values } from '../../src/bench/measure.ts'
import { checkTargets, verdictOf } from '../../src/bench/targets.ts'
import { valuesOf } from './played.ts'

const segment = (name: string, runs: readonly Partial<Values>[]) => ({
  name,
  numbers: mergeRuns(runs.map((run) => valuesOf(run))),
})
const verdicts = (runs: readonly Partial<Values>[], targets: Parameters<typeof checkTargets>[1]) =>
  checkTargets([segment('main', runs)], targets).map((each) => each.verdict)

it.each([
  ['pass', [14, 15, 16.7]],
  ['fail', [16.8, 17, 30]],
  // One run on the other side of the target: noise would decide.
  ['close', [15, 16, 17]],
  ['close', [16, 17, 18]],
])('a target is %s when the runs give %j against 16.7', (verdict, means) => {
  expect(
    verdicts(
      means.map((mean_ms) => ({ mean_ms })),
      { mean_ms: 16.7 },
    ),
  ).toEqual([verdict])
})

it('a target on a number nothing measured is unmeasured, not passed', () => {
  expect(verdicts([{ gpu_ms: null }], { gpu_ms: 8 })).toEqual(['unmeasured'])
})

it('every segment is held to every target, and one miss fails the bench', () => {
  const checks = checkTargets(
    [segment('hall', [{ errors: 0 }]), segment('yard', [{ errors: 2 }])],
    { errors: 0, mean_ms: 5 },
  )
  expect(checks.map((each) => `${each.segment} ${each.metric} ${each.verdict}`)).toEqual([
    'hall mean_ms pass',
    'hall errors pass',
    'yard mean_ms pass',
    'yard errors fail',
  ])
  expect(verdictOf(checks)).toBe('fail')
})

it('a bench passes only when every target does', () => {
  const some = (runs: readonly Partial<Values>[]) =>
    verdictOf(checkTargets([segment('main', runs)], { mean_ms: 5, gpu_ms: 5 }))
  expect(some([{}])).toBe('pass')
  expect(some([{ gpu_ms: null }])).toBe('undecided')
  expect(some([{ mean_ms: 4 }, { mean_ms: 6 }])).toBe('undecided')
  expect(verdictOf([])).toBe('no targets')
})
