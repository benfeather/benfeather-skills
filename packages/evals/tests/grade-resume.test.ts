import { cp, mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { gradeFixture } from '../src/grade-fixture.ts'
import { MAX_FAILURES_IN_A_ROW } from '../src/judge-pairs.ts'
import { type Fixture, loadFixture } from '../src/load-fixture.ts'
import {
  fakeGrader,
  fakeGradingContext,
  type GraderAct,
  prefer,
  USAGE_LIMIT,
} from './fake-grader.ts'
import { writeFakeRuns } from './fake-runs.ts'
import { GREET_FIX, TASKS } from './harness-fixtures.ts'

let work = ''

/** A grader timeout short enough for a test, long enough for a shell to start. */
const SHORT_TIMEOUT_MS = 200

/** Two runs of the baseline and one of a skill: each meets the other condition's, in both orders. */
const JUDGEMENTS = 4

beforeAll(async () => {
  work = await mkdtemp(join(tmpdir(), 'evals-resume-'))
})

afterAll(async () => {
  await rm(work, { recursive: true, force: true })
})

/**
 * Copies the synthetic greet fixture and records its runs.
 *
 * @param name - The copy's folder, under the test's work folder.
 * @returns The fixture and the folder its runs went to.
 */
async function recorded(name: string): Promise<{ fixture: Fixture; runsDir: string }> {
  const fixtureDir = join(work, name, 'synthetic-greet')
  const runsDir = join(work, name, 'runs')
  await cp(join(TASKS, 'synthetic-greet'), fixtureDir, { recursive: true })
  const fixture = await loadFixture(fixtureDir, fakeGradingContext().exec)
  await writeRuns(fixture, runsDir)
  return { fixture, runsDir }
}

/**
 * Records two runs of the baseline and one of a skill, under the fixture's registration.
 *
 * @param fixture - The fixture.
 * @param runsDir - Where run folders go.
 */
async function writeRuns(fixture: Fixture, runsDir: string): Promise<void> {
  await writeFakeRuns(runsDir, fixture, [
    { condition: 'none', diff: GREET_FIX },
    { condition: 'none', diff: GREET_FIX },
    { condition: 'mine', skills: ['tidy'], diff: GREET_FIX },
  ])
}

/**
 * A grader that counts its sessions and acts as `act` says for each.
 *
 * @param act - What the grader does in its nth session, from 1.
 * @returns The grading context, and how many sessions it has run so far.
 */
function counting(act: (session: number) => GraderAct = () => prefer('')) {
  let sessions = 0
  const grader = fakeGrader(() => {
    sessions += 1
    return act(sessions)
  })
  return {
    context: fakeGradingContext(() => grader, SHORT_TIMEOUT_MS),
    sessions: () => sessions,
  }
}

describe('grading through grader failures', () => {
  it('stops after failures in a row, naming the cause, rather than grading on', async () => {
    const { fixture, runsDir } = await recorded('stops')
    const { context, sessions } = counting(() => ({ fails: USAGE_LIMIT }))
    const grading = gradeFixture(fixture, runsDir, context)
    await expect(grading).rejects.toMatchObject({
      reason: 'grader-failed',
      message: expect.stringContaining('usage limit'),
    })
    expect(sessions()).toBe(MAX_FAILURES_IN_A_ROW)
  })

  it('fails only the judgement a hung grader was on, recording why', async () => {
    const { fixture, runsDir } = await recorded('hangs')
    const { context } = counting((session) => (session === 1 ? { hangs: true } : prefer('')))
    const { scorecard } = await gradeFixture(fixture, runsDir, context)
    const judgements = scorecard.cohorts.flatMap((cohort) => cohort.judgements)
    const failed = judgements.filter((each) => each.better === null)
    expect(failed).toEqual([expect.objectContaining({ unreadable: 'failed' })])
    expect(failed[0]?.reason).toMatch(/exited [1-9]/u)
    expect(judgements.length).toBe(JUDGEMENTS)
  })

  it('resumes, asking only for the judgements that are missing or failed', async () => {
    const { fixture, runsDir } = await recorded('resumes')
    const readable = JUDGEMENTS - MAX_FAILURES_IN_A_ROW
    const limited = counting((session) =>
      session <= readable ? prefer('') : { fails: USAGE_LIMIT },
    )
    await expect(gradeFixture(fixture, runsDir, limited.context)).rejects.toMatchObject({
      reason: 'grader-failed',
    })
    const resumed = counting()
    const { scorecard } = await gradeFixture(fixture, runsDir, resumed.context)
    expect(resumed.sessions()).toBe(JUDGEMENTS - readable)
    expect(scorecard.cohorts[0]?.judgements.every(({ better }) => better !== null)).toBe(true)
    const again = counting()
    await gradeFixture(fixture, runsDir, again.context)
    expect(again.sessions()).toBe(0)
  })

  it('asks again for every judgement once the fixture’s registration changes', async () => {
    const { fixture, runsDir } = await recorded('reregistered')
    await gradeFixture(fixture, runsDir, counting().context)
    await mkdir(join(fixture.dir, 'checks'), { recursive: true })
    await writeFile(join(fixture.dir, 'checks', 'extra.sh'), 'exit 0\n')
    const changed = await loadFixture(fixture.dir, fakeGradingContext().exec)
    const runs = join(runsDir, fixture.name)
    const folders = await readdir(runs, { withFileTypes: true })
    await Promise.all(
      folders
        .filter((entry) => entry.isDirectory())
        .map((entry) => rm(join(runs, entry.name), { recursive: true })),
    )
    await writeRuns(changed, runsDir)
    const regraded = counting()
    await gradeFixture(changed, runsDir, regraded.context)
    expect(regraded.sessions()).toBe(JUDGEMENTS)
  })
})
