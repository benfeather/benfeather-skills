import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { gradeFixture, type GradedFixture } from '../src/grade-fixture.ts'
import { JUDGEMENT_LOG_FILE } from '../src/judgement-log.ts'
import { asksForVerdict, fakeGrader, fakeGradingContext, inProcessExec } from './fake-grader.ts'
import { writeFakeRuns } from './fake-runs.ts'
import { GREET_FIX, loadGreet } from './harness-fixtures.ts'

/** Two runs of each condition, each meeting the other condition's in both orders. */
const JUDGEMENTS = 8

let runsDir = ''

beforeEach(async () => {
  runsDir = await mkdtemp(join(tmpdir(), 'evals-reworded-'))
})

afterEach(async () => {
  await rm(runsDir, { recursive: true, force: true })
})

/**
 * Grades the recorded runs in process, with a grader that finds one side better every time.
 *
 * @param better - Which side.
 * @param orders - How many orders each pair is judged in, or undefined for the default.
 * @returns The graded fixture.
 */
async function grade(better: 'A' | 'B', orders?: 'both'): Promise<GradedFixture> {
  const { fixture } = await loadGreet()
  const grader = fakeGrader((prompt) => ({
    writes: JSON.stringify(asksForVerdict(prompt) ? { better, reason: 'fake' } : { why: [] }),
  }))
  const context = fakeGradingContext(() => grader, undefined, inProcessExec)
  return gradeFixture(fixture, runsDir, { ...context, orders })
}

describe('grading a cohort some of whose pairs a grader was once shown differently', () => {
  it('judges those pairs anew and reuses the others, in both orders if it was judged in both', async () => {
    const { fixture } = await loadGreet()
    const runs = ['none', 'mine', 'none', 'mine'].map((condition) => ({
      condition,
      diff: GREET_FIX,
    }))
    await writeFakeRuns(runsDir, fixture, runs)
    await grade('A', 'both')
    const file = join(runsDir, fixture.name, JUDGEMENT_LOG_FILE)
    const lines = (await readFile(file, 'utf8')).trimEnd().split('\n')
    const reworded = lines.slice(0, 3)
    const earlier = reworded.map((line) =>
      line.replace(/"inputDigest":"\w+"/u, `"inputDigest":"${'0'.repeat(64)}"`),
    )
    await writeFile(file, `${[...earlier, ...lines.slice(3)].join('\n')}\n`)

    const [cohort] = (await grade('B')).scorecard.cohorts

    expect(cohort?.orders).toBe('both')
    const count = (side: string): number =>
      cohort?.judgements.filter((judgement) => judgement.better === side).length ?? 0
    expect(count('B')).toBe(reworded.length)
    expect(count('A')).toBe(JUDGEMENTS - reworded.length)
  })
})
