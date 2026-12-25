import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { gradeFixture } from '../src/grade-fixture.ts'
import { fakeGrader, fakeGradingContext } from './fake-grader.ts'
import { type FakeRun, writeFakeRuns } from './fake-runs.ts'
import { GREET_FIX, loadGreet } from './harness-fixtures.ts'

/** A run stopped before it changed anything. */
const TRIGGER: FakeRun = { condition: 'mine', skills: ['tdd'], diff: '', maxTurns: 1 }

let work = ''

beforeEach(async () => {
  work = await mkdtemp(join(tmpdir(), 'evals-trigger-'))
})

afterEach(async () => {
  await rm(work, { recursive: true, force: true })
})

describe('grading a folder that holds trigger runs', () => {
  it('leaves them out: only full runs are counted, checked and judged', async () => {
    const { fixture } = await loadGreet()
    await writeFakeRuns(work, fixture, [
      TRIGGER,
      { condition: 'none', diff: GREET_FIX },
      { condition: 'mine', skills: ['tdd'], diff: GREET_FIX },
    ])
    const { scorecard } = await gradeFixture(
      fixture,
      work,
      fakeGradingContext(() => fakeGrader()),
    )
    const [cohort] = scorecard.cohorts
    expect(cohort?.conditions.map(({ condition, runs }) => [condition, runs])).toEqual([
      ['none', 1],
      ['mine', 1],
    ])
    expect(cohort?.conditions[1]?.checkPassRate).toBe(1)
    expect(cohort?.judgements).toHaveLength(2)
  })

  it('has nothing to grade when it holds no full run', async () => {
    const { fixture } = await loadGreet()
    await writeFakeRuns(work, fixture, [TRIGGER])
    await expect(
      gradeFixture(
        fixture,
        work,
        fakeGradingContext(() => fakeGrader()),
      ),
    ).rejects.toMatchObject({ reason: 'no-runs' })
  })
})
