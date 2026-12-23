import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { gradeFixture, type GradedFixture } from '../src/grade-fixture.ts'
import type { Fixture } from '../src/load-fixture.ts'
import { fakeGrader, fakeGradingContext, inProcessExec, PREFERRED } from './fake-grader.ts'
import { writeFakeRuns } from './fake-runs.ts'
import { GREET_FIX, loadGreet } from './harness-fixtures.ts'

const PREFERRED_FIX = GREET_FIX.replace('world}!"\n', `world}!" ${PREFERRED}\n`)

const context = fakeGradingContext(() => fakeGrader(), undefined, inProcessExec)

let runsDir = ''
let fixture: Fixture | undefined
let againstNone: GradedFixture | undefined
let againstCurrent: GradedFixture | undefined

/**
 * The conditions a scorecard graded.
 *
 * @param graded - The graded fixture.
 * @returns Their names, sorted.
 */
function conditionsOf(graded: GradedFixture): string[] {
  return graded.scorecard.cohorts[0]!.conditions.map(({ condition }) => condition).toSorted()
}

beforeAll(async () => {
  runsDir = await mkdtemp(join(tmpdir(), 'evals-pairs-'))
  ;({ fixture } = await loadGreet())
  await writeFakeRuns(
    runsDir,
    fixture,
    [1, 2, 3].flatMap(() => [
      { condition: 'none', diff: GREET_FIX },
      { condition: 'current', words: 900, diff: PREFERRED_FIX },
      { condition: 'rewritten', words: 500, diff: PREFERRED_FIX },
    ]),
  )
  againstNone = await gradeFixture(fixture, runsDir, context, ['current', 'none'])
  againstCurrent = await gradeFixture(fixture, runsDir, context, ['rewritten', 'current'])
})

afterAll(async () => {
  await rm(runsDir, { recursive: true, force: true })
})

describe('gradeFixture given a pair', () => {
  it('holds a condition against the baseline by the keep rule', () => {
    expect(conditionsOf(againstNone!)).toEqual(['current', 'none'])
    const [cohort] = againstNone!.scorecard.cohorts
    expect(cohort!.verdicts).toMatchObject([{ condition: 'current', keep: true }])
    expect(cohort!.tie).toBeNull()
  })

  it('settles any other pair as the tie pair, under the fixture’s own registration', () => {
    expect(conditionsOf(againstCurrent!)).toEqual(['current', 'rewritten'])
    const [cohort] = againstCurrent!.scorecard.cohorts
    expect(cohort!.tie).toMatchObject({ winner: 'rewritten', by: 'words' })
    expect(againstCurrent!.scorecard.registration).toBe(againstNone!.scorecard.registration)
  })

  it('writes each pair’s scorecard to its own files', async () => {
    const written = async (name: string) => readFile(join(runsDir, fixture!.name, name), 'utf8')
    expect(await written('scorecard-current-vs-none.md')).toBe(againstNone!.report)
    expect(await written('scorecard-rewritten-vs-current.md')).toBe(againstCurrent!.report)
  })

  it.each([[['current']], [['current', 'current']], [['none', 'current', 'rewritten']]])(
    'refuses %j as a pair',
    async (names) => {
      const grading = gradeFixture(fixture!, runsDir, context, names)
      await expect(grading).rejects.toMatchObject({ reason: 'bad-condition' })
    },
  )

  it('refuses a pair with a condition that has no runs', async () => {
    const grading = gradeFixture(fixture!, runsDir, context, ['rewritten', 'missing'])
    await expect(grading).rejects.toMatchObject({ reason: 'no-runs' })
  })
})
