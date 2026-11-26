import { expect, it } from 'vitest'

import { sweepCases, type SweepShard } from '../../src/engine/sweep-verdict.ts'

const shard = (start: number, n: number, output: string): SweepShard => ({
  start,
  n,
  result: { command: ['godot'], exitCode: 0, timedOut: false, output, log: 'shard.log' },
})

const replay = (seed: number) => `godot-dev seed sweep ${seed} 1`

it('a shard that logs only its summary passed every seed it was given', () => {
  const cases = sweepCases([shard(4, 3, 'Sweep: 3 seeds, 0 failed\n')], replay)
  expect(cases).toEqual([
    { name: 'seed 4', ok: true },
    { name: 'seed 5', ok: true },
    { name: 'seed 6', ok: true },
  ])
})

it('a shard that logs nothing reports no seed, leaving them to the expected count', () => {
  expect(sweepCases([shard(0, 2, '')], replay)).toEqual([])
})

it('a summary beside a failed seed passes none of the seeds the shard left unreported', () => {
  const cases = sweepCases(
    [shard(0, 2, 'Seed 1: FAILED desync\nSweep: 2 seeds, 1 failed\n')],
    replay,
  )
  expect(cases.map((c) => [c.name, c.ok])).toEqual([['seed 1', false]])
})
