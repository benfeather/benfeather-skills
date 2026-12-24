import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { gradeFixture } from '../src/grade-fixture.ts'
import { MAX_FAILURES_IN_A_ROW } from '../src/judge-pairs.ts'
import type { Fixture } from '../src/load-fixture.ts'
import {
  asksForVerdict,
  fakeGrader,
  fakeGradingContext,
  type GraderAct,
  inProcessExec,
  prefer,
  PREFERRED,
  USAGE_LIMIT,
} from './fake-grader.ts'
import { writeFakeRuns } from './fake-runs.ts'
import { GREET_FIX, loadGreet } from './harness-fixtures.ts'

const PREFERRED_FIX = GREET_FIX.replace('world}!"\n', `world}!" ${PREFERRED}\n`)

/** Two runs of each condition meet in both orders, and the skill's side wins every time. */
const JUDGEMENTS = 8

let work = ''
let fixture: Fixture | undefined

beforeAll(async () => {
  work = await mkdtemp(join(tmpdir(), 'evals-why-'))
  ;({ fixture } = await loadGreet())
})

afterAll(async () => {
  await rm(work, { recursive: true, force: true })
})

/**
 * Records two runs of no skill and two of one.
 *
 * @param name - The runs' folder, under the test's work folder.
 * @param diff - The change the skill's runs made.
 * @param noneDiff - The change the others made.
 * @returns The folder.
 */
async function recorded(name: string, diff = PREFERRED_FIX, noneDiff = GREET_FIX): Promise<string> {
  const runsDir = join(work, name)
  await writeFakeRuns(
    runsDir,
    fixture!,
    [1, 2].flatMap(() => [
      { condition: 'none', diff: noneDiff },
      { condition: 'mine', skills: ['tidy'], diff },
    ]),
  )
  return runsDir
}

/**
 * Grades the pair, with a grader that judges by its taste and answers why as told.
 *
 * @param runsDir - The runs.
 * @param act - What it does when asked why.
 * @returns The pair's cohort, the report, and each input that asked why.
 */
async function explained(runsDir: string, act: GraderAct) {
  const asked: string[] = []
  const grader = fakeGrader((prompt) => {
    if (asksForVerdict(prompt)) return prefer(prompt)
    asked.push(prompt)
    return act
  })
  const context = fakeGradingContext(() => grader, undefined, inProcessExec)
  const { scorecard, report } = await gradeFixture(fixture!, runsDir, context, ['mine', 'none'])
  return { cohort: scorecard.cohorts[0]!, report, asked }
}

/**
 * A grader's answer to why.
 *
 * @param why - Its lines, each with the reasons it cites.
 * @returns What the grader does.
 */
function answers(...why: readonly { did: string; reasons: readonly number[] }[]): GraderAct {
  return { writes: JSON.stringify({ why }) }
}

describe('a scorecard’s why', () => {
  it('says what the preferred side did, with how many judgements gave each reason', async () => {
    const act = answers(
      { did: 'quotes its argument', reasons: [3] },
      { did: 'says each thing\n once', reasons: [1, 2, 2, 999] },
    )
    const { cohort, report } = await explained(await recorded('counted'), act)
    expect(cohort.why).toEqual([
      expect.objectContaining({
        preferred: 'mine',
        over: 'none',
        judgements: { preferring: JUDGEMENTS, readable: JUDGEMENTS },
        lines: [
          { did: 'says each thing once', judgements: 2 },
          { did: 'quotes its argument', judgements: 1 },
        ],
      }),
    ])
    expect(report).toMatch(/^### Why mine was preferred over none/mu)
    expect(report).toMatch(/^- says each thing once \(2\)$/mu)
  })

  it('explains the baseline when that is the preferred side', async () => {
    const runsDir = await recorded('baseline', GREET_FIX, PREFERRED_FIX)
    const { cohort } = await explained(runsDir, answers({ did: 'is shorter', reasons: [1] }))
    expect(cohort.why).toEqual([expect.objectContaining({ preferred: 'none', over: 'mine' })])
  })

  it('has at most six lines, those most judgements gave', async () => {
    const lines = Array.from({ length: 8 }, (_, index) => ({
      did: `did ${index}`,
      reasons: Array.from({ length: index + 1 }, (__, reason) => reason + 1),
    }))
    const { cohort } = await explained(await recorded('capped'), answers(...lines))
    const [why] = cohort.why
    const dids = why && 'lines' in why ? why.lines.map(({ did }) => did) : []
    expect(dids).toEqual(['did 7', 'did 6', 'did 5', 'did 4', 'did 3', 'did 2'])
  })

  it('is asked for once, however often the scorecard is made', async () => {
    const runsDir = await recorded('cached')
    const act = answers({ did: 'says each thing once', reasons: [1] })
    const first = await explained(runsDir, act)
    const second = await explained(runsDir, act)
    expect(first.asked).toHaveLength(1)
    expect(second.asked).toHaveLength(0)
    expect(second.report).toBe(first.report)
  })

  it('is absent, and not asked for, when neither side was preferred', async () => {
    const { cohort, report, asked } = await explained(
      await recorded('tied', GREET_FIX),
      answers({ did: 'nothing', reasons: [1] }),
    )
    expect(cohort.why).toEqual([])
    expect(report).not.toContain('### Why')
    expect(asked).toHaveLength(0)
  })

  it.each([
    ['fails', { fails: USAGE_LIMIT }, 'usage limit'],
    ['cites no judgement', answers({ did: 'is better', reasons: [999] }), 'cites no judgement'],
  ])('says so when the grader %s, keeps the verdict, and asks again', async (name, act, cause) => {
    const runsDir = await recorded(name)
    const { cohort, report } = await explained(runsDir, act)
    expect(cohort.why).toEqual([
      expect.objectContaining({ withheld: expect.stringContaining(cause) }),
    ])
    expect(cohort.conditions.every(({ meanScore }) => meanScore !== null)).toBe(true)
    expect(report).toContain(cause)
    const again = await explained(runsDir, answers({ did: 'is better', reasons: [1] }))
    expect(again.asked).toHaveLength(1)
    expect(again.report).toMatch(/^- is better \(1\)$/mu)
  })

  it('is not asked of a grader that has stopped', async () => {
    let judged = 0
    let asked = 0
    const grader = fakeGrader((prompt) => {
      if (!asksForVerdict(prompt)) asked += 1
      judged += 1
      return judged > JUDGEMENTS - MAX_FAILURES_IN_A_ROW ? { fails: USAGE_LIMIT } : prefer(prompt)
    })
    const context = fakeGradingContext(() => grader, undefined, inProcessExec)
    const { scorecard } = await gradeFixture(fixture!, await recorded('stopped'), context)
    expect(asked).toBe(0)
    expect(scorecard.cohorts[0]!.why).toEqual([
      expect.objectContaining({ withheld: expect.stringContaining('stopped') }),
    ])
  })
})
