import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { gradeFixture, type GradedFixture } from '../src/grade-fixture.ts'
import type { Fixture } from '../src/load-fixture.ts'
import { RUN_FILES } from '../src/run-record.ts'
import { fakeGrader, fakeGradingContext, inProcessExec, PREFERRED } from './fake-grader.ts'
import { type FakeRun, writeFakeRuns } from './fake-runs.ts'
import { GREET_FIX, loadGreet } from './harness-fixtures.ts'

let work = ''
let fixture: Fixture | undefined
let graded: GradedFixture | undefined

/** A harness whose grader writes a verdict that can't be read. */
const BROKEN_HARNESS = 'broken'

/** Real commands, and fake graders; the broken harness's grader writes nonsense. */
const context = fakeGradingContext((harness) =>
  harness === BROKEN_HARNESS ? fakeGrader(() => ({ writes: 'not json' })) : fakeGrader(),
)

/** The fix, marked as the one the fake grader prefers. */
const PREFERRED_FIX = GREET_FIX.replace('world}!"\n', `world}!" ${PREFERRED}\n`)

/**
 * Repeats a run as often as a verdict needs: three each is the fewest that can reach alpha.
 *
 * @param run - The run.
 * @returns Three of it.
 */
function threeOf(run: FakeRun): FakeRun[] {
  return [run, run, run]
}

beforeAll(async () => {
  work = await mkdtemp(join(tmpdir(), 'evals-grade-'))
  ;({ fixture } = await loadGreet())
  await writeFakeRuns(join(work, 'runs'), fixture, [
    { condition: 'none', diff: GREET_FIX, turns: 4 },
    { condition: 'none', diff: '', turns: 2 },
    { condition: 'none', diff: GREET_FIX, turns: 3 },
    ...threeOf({ condition: 'good-skill', skills: ['tidy-shell'], diff: PREFERRED_FIX }),
    ...threeOf({ condition: 'none', harness: 'other', diff: GREET_FIX }),
    ...threeOf({
      condition: 'useless-skill',
      harness: 'other',
      skills: ['useless'],
      diff: GREET_FIX,
    }),
    { condition: 'none', harness: BROKEN_HARNESS, diff: GREET_FIX },
    { condition: 'good-skill', harness: BROKEN_HARNESS, diff: PREFERRED_FIX },
  ])
  graded = await gradeFixture(fixture, join(work, 'runs'), context)
})

afterAll(async () => {
  await rm(work, { recursive: true, force: true })
})

/**
 * Writes the diff that adds a file.
 *
 * @param path - The file.
 * @param lines - Its lines.
 * @returns The diff.
 */
function newFile(path: string, lines: readonly string[]): string {
  const header = `diff --git a/${path} b/${path}\nnew file mode 100644\n--- /dev/null\n+++ b/${path}\n`
  return `${header}@@ -0,0 +1,${lines.length} @@\n${lines.map((line) => `+${line}\n`).join('')}`
}

/**
 * Finds the cohort of a harness's runs.
 *
 * @param harness - The harness.
 * @returns Its cohort.
 */
function cohort(harness: string) {
  return graded!.scorecard.cohorts.find((each) => each.harness === harness)!
}

/**
 * Finds a cohort's summary for a condition.
 *
 * @param harness - The cohort's harness.
 * @param condition - The condition.
 * @returns Its summary.
 */
function summary(harness: string, condition: string) {
  return cohort(harness).conditions.find((each) => each.condition === condition)!
}

/**
 * Reads a run's condition from its folder name.
 *
 * @param run - The run folder's name.
 * @returns The condition.
 */
function conditionOf(run: string): string | undefined {
  return ['none', 'good-skill', 'useless-skill'].find((condition) => run.endsWith(`-${condition}`))
}

describe('gradeFixture', () => {
  it('scores the run the grader prefers above the baseline, and keeps its skill', () => {
    expect(summary('fake', 'good-skill').meanScore).toBeGreaterThan(
      summary('fake', 'none').meanScore!,
    )
    expect(cohort('fake').verdicts).toEqual([
      { condition: 'good-skill', baseline: 'none', margin: 1, p: 1 / 20, keep: true },
    ])
  })

  it('cuts a skill whose runs the grader can’t tell from the baseline', () => {
    expect(cohort('other').verdicts).toEqual([
      {
        condition: 'useless-skill',
        baseline: 'none',
        margin: 0,
        p: expect.any(Number),
        keep: false,
      },
    ])
  })

  it('counts the checks each condition’s runs pass', () => {
    expect(summary('fake', 'none').checkPassRate).toBeLessThan(1)
    expect(summary('fake', 'good-skill').checkPassRate).toBe(1)
  })

  it('traces a failing run to the checks that failed it, with their exit codes', () => {
    const { checks, runs } = summary('fake', 'none')
    expect(checks).toHaveLength(runs)
    const failing = checks.filter(({ results }) => results.some(({ passed }) => !passed))
    expect(failing.length).toBeGreaterThan(0)
    for (const { run, results } of failing) {
      expect(conditionOf(run)).toBe('none')
      for (const result of results) {
        expect(fixture!.checks.map((check) => check.name)).toContain(result.name)
        expect(result.passed).toBe('exitCode' in result && result.exitCode === 0)
      }
    }
  })

  it('judges each pair of runs from different conditions in both orders, within a cohort', () => {
    for (const { judgements } of graded!.scorecard.cohorts) {
      const pairs = judgements.map(({ a, b }) => `${a} ${b}`)
      expect(judgements.length).toBeGreaterThan(0)
      for (const { a, b } of judgements) {
        expect(pairs).toContain(`${b} ${a}`)
        expect(conditionOf(a)).not.toBe(conditionOf(b))
      }
    }
  })

  it('shows the grader code that holds a condition’s name as written, and no skill or run name', async () => {
    const code = ['var current = get_tree().current_scene', 'return None  # none left, nonexistent']
    const runsDir = join(work, 'named')
    await writeFakeRuns(runsDir, fixture!, [
      { condition: 'none', diff: newFile('scene.gd', code) },
      {
        condition: 'current',
        skills: ['tidy-shell'],
        diff: newFile('notes.md', ['Per tidy-shell, on fake-standard']),
      },
    ])
    const offline = fakeGradingContext(() => fakeGrader(), undefined, inProcessExec)
    const { scorecard } = await gradeFixture(fixture!, runsDir, offline)
    const { judgements } = scorecard.cohorts[0]!
    expect(judgements.length).toBeGreaterThan(0)
    for (const { input, a, b } of judgements) {
      for (const line of code) expect(input).toContain(`+${line}\n`)
      for (const label of ['tidy-shell', 'fake-standard', a, b]) expect(input).not.toContain(label)
    }
  })

  it('reports the spread, turns, tokens and activation of each condition', () => {
    const none = summary('fake', 'none')
    expect(none).toMatchObject({ runs: 3, activationRate: null })
    expect(none.spread).toBeGreaterThanOrEqual(0)
    expect(none.medianTurns).toBeGreaterThan(2)
    expect(none.medianTurns).toBeLessThan(4)
    expect(none.medianTokens.input).toBeGreaterThan(none.medianTokens.output)
    expect(summary('fake', 'good-skill').activationRate).toBe(1)
  })

  it('leaves a condition unscored, with no verdict, when the grader’s verdicts can’t be read', () => {
    expect(summary(BROKEN_HARNESS, 'good-skill').meanScore).toBeNull()
    expect(cohort(BROKEN_HARNESS).verdicts[0]).toMatchObject({ margin: null, keep: null })
    for (const judgement of cohort(BROKEN_HARNESS).judgements) {
      expect(judgement).toMatchObject({ better: null, unreadable: 'malformed' })
    }
  })

  it('reports a condition’s word count only when its runs share one', async () => {
    const runsDir = join(work, 'worded')
    await writeFakeRuns(runsDir, fixture!, [
      { condition: 'current', words: 900, diff: '' },
      { condition: 'current', words: 900, diff: '' },
      { condition: 'edited', words: 800, diff: '' },
      { condition: 'edited', words: 700, diff: '' },
      { condition: 'recorded-before', diff: '' },
    ])
    const dir = join(runsDir, fixture!.name)
    const old = (await readdir(dir)).find((name) => name.endsWith('recorded-before'))!
    const file = join(dir, old, RUN_FILES.record)
    const { words: _, ...record } = JSON.parse(await readFile(file, 'utf8'))
    await writeFile(file, JSON.stringify(record))
    const { scorecard } = await gradeFixture(fixture!, runsDir, context)
    const words = scorecard.cohorts[0]!.conditions.map((each) => [each.condition, each.words])
    expect(Object.fromEntries(words)).toEqual({
      current: 900,
      edited: null,
      'recorded-before': null,
    })
  })

  it('settles two builds of our skills, as good as each other, for the shorter', async () => {
    const keep = { baseline: 'none', margin: 0.25, tie: ['rewritten', 'current'] } as const
    const paired = { ...fixture!, keep }
    const runsDir = join(work, 'paired')
    await writeFakeRuns(runsDir, paired, [
      ...threeOf({ condition: 'current', words: 900, diff: PREFERRED_FIX }),
      ...threeOf({ condition: 'rewritten', words: 500, diff: PREFERRED_FIX }),
    ])
    const offline = fakeGradingContext(() => fakeGrader(), undefined, inProcessExec)
    const { scorecard, report } = await gradeFixture(paired, runsDir, offline)
    expect(scorecard.cohorts[0]!.tie).toEqual({
      pair: keep.tie,
      winner: 'rewritten',
      by: 'words',
      margin: 0,
      p: expect.any(Number),
    })
    expect(report).toMatch(/^\| current \| 3 \| 900 \|/mu)
    expect(report).toMatch(/^\| rewritten \| 3 \| 500 \|/mu)
    expect(report).toMatch(/^- rewritten against current: \*\*rewritten\*\*/mu)
  })

  it('writes the scorecard and its report beside the runs', async () => {
    const dir = join(work, 'runs', fixture!.name)
    const json = await readFile(join(dir, 'scorecard.json'), 'utf8')
    expect(JSON.parse(json)).toEqual(graded!.scorecard)
    expect(await readFile(join(dir, 'scorecard.md'), 'utf8')).toBe(graded!.report)
  })

  it('refuses a runs folder holding something that is not a run', async () => {
    await mkdir(join(work, 'stray', fixture!.name, 'not-a-run'), { recursive: true })
    await expect(gradeFixture(fixture!, join(work, 'stray'), context)).rejects.toMatchObject({
      reason: 'bad-run',
    })
  })

  it('refuses a fixture with no runs', async () => {
    await expect(gradeFixture(fixture!, join(work, 'empty'), context)).rejects.toMatchObject({
      reason: 'no-runs',
    })
  })
})
