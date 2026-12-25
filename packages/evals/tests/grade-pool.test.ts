import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { gradeFixture } from '../src/grade-fixture.ts'
import { gradePool } from '../src/grade-pool.ts'
import type { Fixture } from '../src/load-fixture.ts'
import { fakeGrader, fakeGradingContext, inProcessExec, PREFERRED } from './fake-grader.ts'
import { writeFakeRuns } from './fake-runs.ts'
import { GREET_FIX, loadGreet } from './harness-fixtures.ts'

const PREFERRED_FIX = GREET_FIX.replace('world}!"\n', `world}!" ${PREFERRED}\n`)

const context = fakeGradingContext(() => fakeGrader(), undefined, inProcessExec)

let runsDir = ''
let small: Fixture
let large: Fixture

/**
 * Records a fixture's runs: `mine` with the change the grader prefers, `none` and `other` without.
 *
 * @param fixture - The fixture.
 * @param count - How many runs of each condition.
 */
async function recordRuns(fixture: Fixture, count: number): Promise<void> {
  await writeFakeRuns(
    runsDir,
    fixture,
    Array.from({ length: count }, () => [
      { condition: 'none', diff: GREET_FIX },
      { condition: 'mine', diff: PREFERRED_FIX },
      { condition: 'other', diff: GREET_FIX },
    ]).flat(),
  )
}

beforeAll(async () => {
  runsDir = await mkdtemp(join(tmpdir(), 'evals-pool-'))
  const { fixture } = await loadGreet()
  const keep = { baseline: 'none', margin: 0.25 }
  small = { ...fixture, name: 'small', keep }
  large = { ...fixture, name: 'large', keep: { ...keep, tie: ['mine', 'other'] } }
  await Promise.all([recordRuns(small, 2), recordRuns(large, 3)])
})

afterAll(async () => {
  await rm(runsDir, { recursive: true, force: true })
})

describe('gradePool', () => {
  it('grades the pair of each fixture, and writes one verdict beside their folders', async () => {
    const { pool, report } = await gradePool([small, large], ['mine', 'none'], { runsDir, context })
    expect(pool.fixtures).toEqual(['small', 'large'])
    // Perfect separation: 1 of 6 relabellings of two runs each, by 1 of 20 of three each.
    expect(pool.cohorts[0]?.verdict).toMatchObject({ p: expect.closeTo(1 / 120, 12), keep: true })
    const read = (name: string) => readFile(join(runsDir, name), 'utf8')
    expect(await read('pool-mine-vs-none.md')).toBe(report)
    expect(JSON.parse(await read('pool-mine-vs-none.json'))).toEqual(
      JSON.parse(JSON.stringify(pool)),
    )
    expect(await read('small/scorecard-mine-vs-none.md')).toContain('too few runs')
  })

  it('gives a pool of one fixture that fixture’s own verdict, whichever way the pair is named', async () => {
    const own = await gradeFixture(large, runsDir, context, ['mine', 'none'])
    const { pool } = await gradePool([large], ['none', 'mine'], { runsDir, context })
    expect(pool.cohorts[0]?.verdict).toEqual(own.scorecard.cohorts[0]?.verdicts[0])
    expect(pool.cohorts[0]?.verdict.keep).toBe(true)
  })

  it.each([
    ['two conditions beside the baseline', ['mine', 'other']],
    ['the baseline alone', ['none']],
    ['the baseline twice', ['none', 'none']],
    ['three conditions', ['mine', 'none', 'none']],
  ])('refuses %s', async (_, pair) => {
    await expect(gradePool([small], pair, { runsDir, context })).rejects.toMatchObject({
      reason: 'bad-condition',
    })
  })

  it('refuses fixtures it can’t pool: none, one twice, or two that differ in keep rule', async () => {
    const pooling = (...fixtures: Fixture[]) =>
      gradePool(fixtures, ['mine', 'none'], { runsDir, context })
    const strict = { ...large, keep: { ...large.keep, alpha: 0.01 } }
    await expect(pooling()).rejects.toMatchObject({ reason: 'bad-fixture' })
    await expect(pooling(small, small)).rejects.toThrow(/small is in the pool twice/u)
    await expect(pooling(small, strict)).rejects.toThrow(/small and large differ/u)
    const spelled = { ...large, name: 'spelled', keep: { ...large.keep, alpha: 0.05 } }
    await recordRuns(spelled, 3)
    await expect(pooling(small, spelled)).resolves.toBeDefined()
  })
})
