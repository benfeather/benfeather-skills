import { createHash } from 'node:crypto'
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { gradeFixture } from '../src/grade-fixture.ts'
import { type Fixture, loadFixture } from '../src/load-fixture.ts'
import { registrationOf } from '../src/registration.ts'
import { fakeGradingContext, inProcessExec } from './fake-grader.ts'
import { writeFakeRuns } from './fake-runs.ts'
import { GREET_FIX, TASKS } from './harness-fixtures.ts'

const GREET = join(TASKS, 'synthetic-greet')

const context = fakeGradingContext(undefined, undefined, inProcessExec)

let work = ''

beforeAll(async () => {
  work = await mkdtemp(join(tmpdir(), 'evals-sees-run-'))
})

afterAll(async () => {
  await rm(work, { recursive: true, force: true })
})

/**
 * Loads a copy of the greet fixture whose `fixture.json` has more fields.
 *
 * @param name - The copy's folder, under the test's work folder.
 * @param fields - The fields.
 * @returns The fixture.
 */
async function greetWith(name: string, fields: object): Promise<Fixture> {
  const dir = join(work, name, 'synthetic-greet')
  await cp(GREET, dir, { recursive: true })
  const json: object = JSON.parse(await readFile(join(GREET, 'fixture.json'), 'utf8'))
  await writeFile(join(dir, 'fixture.json'), JSON.stringify({ ...json, ...fields }))
  return loadFixture(dir, inProcessExec)
}

/**
 * Grades a run of a skill, whose transcript holds a reply naming it, against one of no skill.
 *
 * @param fixture - The fixture.
 * @param name - The runs' folder, under the test's work folder.
 * @returns Each judgement's input.
 */
async function inputsOf(fixture: Fixture, name: string): Promise<string[]> {
  const reply = 'Greets by name, as tidy-shell asks.'
  const transcript = JSON.stringify({ type: 'result', result: reply })
  const runsDir = join(work, name, 'runs')
  await writeFakeRuns(runsDir, fixture, [
    { condition: 'none', diff: GREET_FIX },
    { condition: 'mine', skills: ['ours:tidy-shell'], diff: GREET_FIX, transcript },
  ])
  const { scorecard } = await gradeFixture(fixture, runsDir, context)
  return scorecard.cohorts.flatMap(({ judgements }) => judgements.map(({ input }) => input))
}

describe('a fixture whose grader sees the runs', () => {
  it('shows it each run’s reply, blinded', async () => {
    const inputs = await inputsOf(await greetWith('opted-in', { graderSeesRun: true }), 'opted-in')
    expect(inputs.length).toBeGreaterThan(0)
    for (const input of inputs) {
      expect(input).toContain('Greets by name')
      expect(input).not.toContain('tidy-shell')
    }
  })

  it('is registered apart from one whose grader does not', async () => {
    const [asShipped, off, on] = await Promise.all([
      loadFixture(GREET, inProcessExec),
      greetWith('off', { graderSeesRun: false }),
      greetWith('on', { graderSeesRun: true }),
    ])
    expect(registrationOf(off)).toBe(registrationOf(asShipped))
    expect(registrationOf(on)).not.toBe(registrationOf(asShipped))
  })
})

describe('a fixture that doesn’t say its grader sees the runs', () => {
  it('keeps the registration its recorded runs were made under', async () => {
    const fixed =
      '{"rubric":"Be right.","keep":{"baseline":"none","margin":0.25},"checks":[],"checkFiles":{}}'
    const fixture: Fixture = {
      ...(await loadFixture(GREET, inProcessExec)),
      rubric: 'Be right.',
      keep: { baseline: 'none', margin: 0.25 },
      checks: [],
      checkFiles: {},
    }
    expect(registrationOf(fixture)).toBe(createHash('sha256').update(fixed).digest('hex'))
  })

  it('shows it the diffs alone', async () => {
    const inputs = await inputsOf(await loadFixture(GREET, inProcessExec), 'as-shipped')
    expect(inputs.length).toBeGreaterThan(0)
    for (const input of inputs) expect(input).not.toContain('Greets by name')
  })
})
