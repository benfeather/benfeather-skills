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
  inProcessExec,
  prefer,
  spawnHangExec,
  USAGE_LIMIT,
} from './fake-grader.ts'
import { writeFakeRuns } from './fake-runs.ts'
import { GREET_FIX, TASKS } from './harness-fixtures.ts'

let work = ''

/** A grader timeout short enough for a test: only a hanging grader runs that long. */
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
 * @param write - Records the runs; {@link writeRuns} by default.
 * @returns The fixture and the folder its runs went to.
 */
async function recorded(
  name: string,
  write: (fixture: Fixture, runsDir: string) => Promise<void> = writeRuns,
): Promise<{ fixture: Fixture; runsDir: string }> {
  const fixtureDir = join(work, name, 'synthetic-greet')
  const runsDir = join(work, name, 'runs')
  await cp(join(TASKS, 'synthetic-greet'), fixtureDir, { recursive: true })
  const fixture = await loadFixture(fixtureDir, inProcessExec)
  await write(fixture, runsDir)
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
 * Records three cohorts: harness `one` with {@link writeRuns}' runs, enough judgements for a
 * failing grader to stop, then `two`, with the fewest runs that get a verdict, and `three`, with
 * one run of each condition.
 *
 * @param fixture - The fixture.
 * @param runsDir - Where run folders go.
 */
async function writeCohorts(fixture: Fixture, runsDir: string): Promise<void> {
  const eachCondition = (harness: string) => [
    { harness, condition: 'none', diff: GREET_FIX },
    { harness, condition: 'mine', skills: ['tidy'], diff: GREET_FIX },
  ]
  await writeFakeRuns(runsDir, fixture, [
    { harness: 'one', condition: 'none', diff: GREET_FIX },
    ...eachCondition('one'),
    ...Array.from({ length: 3 }, () => eachCondition('two')).flat(),
    ...eachCondition('three'),
  ])
}

/**
 * A grader that counts its sessions and acts as `act` says for each.
 *
 * @param act - What the grader does in its nth session, from 1.
 * @param name - The grader's harness name, which names it in the judgement log.
 * @returns The grader, an in-process grading context where it grades every harness, and how
 *   many sessions it has run so far.
 */
function counting(act: (session: number) => GraderAct = () => prefer(''), name = 'fake-grader') {
  let sessions = 0
  const grader = {
    ...fakeGrader(() => {
      sessions += 1
      return act(sessions)
    }),
    name,
  }
  return {
    grader,
    context: fakeGradingContext(() => grader, SHORT_TIMEOUT_MS, inProcessExec),
    sessions: () => sessions,
  }
}

/** A counting grader. */
type Counting = ReturnType<typeof counting>

/**
 * An in-process grading context where harness `two` has one grader and every other harness
 * another.
 *
 * @param others - The grader for `one` and `three`.
 * @param two - The grader for `two`.
 * @returns The context.
 */
function split(others: Counting, two: Counting) {
  return fakeGradingContext(
    (harness) => (harness === 'two' ? two.grader : others.grader),
    SHORT_TIMEOUT_MS,
    inProcessExec,
  )
}

describe('grading through grader failures', () => {
  it('fails only the judgement a hung grader process was on, recording why', async () => {
    const { fixture, runsDir } = await recorded('hangs')
    const { grader } = counting((session) => (session === 1 ? { hangs: true } : prefer('')))
    const spawning = fakeGradingContext(() => grader, SHORT_TIMEOUT_MS, spawnHangExec)
    const { scorecard } = await gradeFixture(fixture, runsDir, spawning)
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
    await gradeFixture(fixture, runsDir, limited.context)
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

  it('skips a limited grader’s cohorts, naming the cause, and grades the rest', async () => {
    const { fixture, runsDir } = await recorded('limited', writeCohorts)
    const limited = counting(() => ({ fails: USAGE_LIMIT }), 'limited')
    const healthy = counting(undefined, 'healthy')
    const { scorecard, report } = await gradeFixture(fixture, runsDir, split(limited, healthy))
    expect(limited.sessions()).toBe(MAX_FAILURES_IN_A_ROW)
    const [one, two, three] = scorecard.cohorts
    expect(two?.judgements.every(({ better }) => better !== null)).toBe(true)
    expect(two?.verdicts.every(({ keep }) => keep !== null)).toBe(true)
    for (const skipped of [one, three]) {
      expect(skipped?.stopped).toContain('usage limit')
      expect(skipped?.judgements).toContainEqual(expect.objectContaining({ unreadable: 'skipped' }))
      expect(skipped?.verdicts.every(({ keep }) => keep === null)).toBe(true)
    }
    expect(report).toContain('usage limit')
  })

  it('asks a limited grader, once it is back, only for the judgements it skipped', async () => {
    const { fixture, runsDir } = await recorded('limited-resumes', writeCohorts)
    const limited = counting(() => ({ fails: USAGE_LIMIT }), 'limited')
    const healthy = counting(undefined, 'healthy')
    const first = await gradeFixture(fixture, runsDir, split(limited, healthy))
    const unread = first.scorecard.cohorts
      .flatMap(({ judgements }) => judgements)
      .filter(({ better }) => better === null)
    const back = counting(undefined, 'limited')
    const asked = healthy.sessions()
    const { scorecard } = await gradeFixture(fixture, runsDir, split(back, healthy))
    expect(back.sessions()).toBe(unread.length)
    expect(healthy.sessions()).toBe(asked)
    expect(scorecard.cohorts.every(({ stopped }) => stopped === null)).toBe(true)
  })
})
