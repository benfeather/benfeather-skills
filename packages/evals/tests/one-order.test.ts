import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { gradeFixture, type GradedFixture } from '../src/grade-fixture.ts'
import type { Fixture } from '../src/load-fixture.ts'
import type { Judgement } from '../src/scorecard.ts'
import {
  asksForVerdict,
  fakeGrader,
  fakeGradingContext,
  inProcessExec,
  prefer,
  PREFERRED,
} from './fake-grader.ts'
import { writeFakeRuns } from './fake-runs.ts'
import { GREET_FIX, loadGreet } from './harness-fixtures.ts'

/** Runs of each condition: even, so a run can be change A as often as change B. */
const RUNS = 4

/** The fix, marked as the one the fake grader prefers. */
const PREFERRED_FIX = GREET_FIX.replace('world}!"\n', `world}!" ${PREFERRED}\n`)

let work = ''
let fixture: Fixture | undefined
let both: GradedFixture | undefined
let one: GradedFixture | undefined

/**
 * Records the same runs of two conditions, taking turns.
 *
 * @param name - Their folder, under the test's work folder.
 * @returns Where the run folders went.
 */
async function recorded(name: string): Promise<string> {
  const runsDir = join(work, name)
  const round = [
    { condition: 'none', diff: GREET_FIX },
    { condition: 'mine', skills: ['tidy'], diff: PREFERRED_FIX },
  ]
  await writeFakeRuns(runsDir, fixture!, Array.from({ length: RUNS }, () => round).flat())
  return runsDir
}

/**
 * Grades runs in process.
 *
 * @param runsDir - Where they are.
 * @param orders - How many orders each pair is judged in, or undefined for the default.
 * @param asked - Told of each judgement asked for.
 * @returns The graded fixture.
 */
function grade(
  runsDir: string,
  orders: 'both' | 'one' | undefined,
  asked: () => void = () => {},
): Promise<GradedFixture> {
  const grader = fakeGrader((prompt) => {
    if (asksForVerdict(prompt)) asked()
    return prefer(prompt)
  })
  const context = fakeGradingContext(() => grader, undefined, inProcessExec)
  return gradeFixture(fixture!, runsDir, { ...context, orders })
}

/**
 * Lists a scorecard's judgements.
 *
 * @param graded - The graded fixture.
 * @returns Its one cohort's judgements.
 */
function judgementsOf(graded: GradedFixture | undefined): readonly Judgement[] {
  return graded?.scorecard.cohorts[0]?.judgements ?? []
}

beforeAll(async () => {
  work = await mkdtemp(join(tmpdir(), 'evals-one-order-'))
  ;({ fixture } = await loadGreet())
  one = await grade(await recorded('one'), 'one')
  both = await grade(await recorded('both'), 'both')
})

afterAll(async () => {
  await rm(work, { recursive: true, force: true })
})

describe('grading each pair in one order', () => {
  it('judges every pair of runs of different conditions once', () => {
    const pairs = judgementsOf(one).map(({ a, b }) => [a, b].toSorted().join(' '))
    expect(new Set(pairs).size).toBe(RUNS * RUNS)
    expect(pairs).toHaveLength(RUNS * RUNS)
  })

  it('shows each run as change A as often as change B', () => {
    const asA = Map.groupBy(judgementsOf(one), ({ a }) => a)
    expect([...asA.values()].map((shown) => shown.length)).toEqual(
      Array.from({ length: 2 * RUNS }, () => RUNS / 2),
    )
  })

  it('reaches the verdict both orders do, under a grader that ignores the order', () => {
    const verdicts = one?.scorecard.cohorts[0]?.verdicts
    expect(verdicts).toMatchObject([{ condition: 'mine', keep: true }])
    expect(verdicts).toEqual(both?.scorecard.cohorts[0]?.verdicts)
  })

  it('reuses the judgements already made in both orders', async () => {
    let asked = 0
    const again = await grade(join(work, 'both'), 'one', () => {
      asked += 1
    })
    expect(asked).toBe(0)
    expect(judgementsOf(again)).toEqual(judgementsOf(one))
  })

  it('is the default, for half the judgements, with each condition first in half of them', async () => {
    const byDefault = judgementsOf(await grade(await recorded('default'), undefined))
    expect(byDefault).toHaveLength(judgementsOf(both).length / 2)
    const noneFirst = byDefault.filter(({ a }) => a.endsWith('-none'))
    expect(noneFirst).toHaveLength(byDefault.length / 2)
  })

  it('leaves a cohort already judged in both orders as it was, asking nothing', async () => {
    const runsDir = await recorded('kept')
    const before = await grade(runsDir, 'both')
    let asked = 0
    const again = await grade(runsDir, undefined, () => {
      asked += 1
    })
    expect(asked).toBe(0)
    expect(again).toEqual(before)
  })

  it('judges in one order a cohort whose runs were not all judged in both', async () => {
    const runsDir = await recorded('grown')
    await grade(runsDir, 'both')
    await writeFakeRuns(runsDir, fixture!, [{ condition: 'none', diff: GREET_FIX }], 2 * RUNS)
    const grown = await grade(runsDir, undefined)
    expect(grown.scorecard.cohorts[0]?.orders).toBe('one')
    expect(judgementsOf(grown)).toHaveLength((RUNS + 1) * RUNS)
  })

  it('says on the scorecard which was used', () => {
    expect(one?.scorecard.cohorts[0]?.orders).toBe('one')
    expect(both?.scorecard.cohorts[0]?.orders).toBe('both')
    expect(one?.report).toContain('each pair in one order')
    expect(both?.report).toContain('each pair in both orders')
  })
})
