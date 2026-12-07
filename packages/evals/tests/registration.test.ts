import { cp, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { gradeFixture } from '../src/grade-fixture.ts'
import { loadFixture } from '../src/load-fixture.ts'
import { runFixture, type RunRequest } from '../src/run-fixture.ts'
import { fakeGradingContext } from './fake-grader.ts'
import { fakeHarness } from './fake-harness.ts'
import { loadGreet, TASKS } from './harness-fixtures.ts'

let work = ''
let fixtureDir = ''
let runsDir = ''

const context = fakeGradingContext()

beforeAll(async () => {
  work = await mkdtemp(join(tmpdir(), 'evals-registration-'))
  fixtureDir = join(work, 'synthetic-greet')
  runsDir = join(work, 'runs')
  await cp(join(TASKS, 'synthetic-greet'), fixtureDir, { recursive: true })
  const { condition } = await loadGreet()
  const fixture = await loadFixture(fixtureDir)
  const request: RunRequest = {
    fixture,
    condition,
    harness: fakeHarness,
    tier: 'standard',
    effort: 'medium',
    runsDir,
  }
  await runFixture(request, context)
})

afterAll(async () => {
  await rm(work, { recursive: true, force: true })
})

describe('pre-registration', () => {
  it('grades runs made under the fixture’s rubric', async () => {
    const { scorecard } = await gradeFixture(await loadFixture(fixtureDir), runsDir, context)
    expect(scorecard.cohorts.length).toBeGreaterThan(0)
  })

  it('refuses a fixture whose rubric changed after its first run', async () => {
    await writeFile(join(fixtureDir, 'rubric.md'), 'Prefer the longer change.\n')
    await expect(
      gradeFixture(await loadFixture(fixtureDir), runsDir, context),
    ).rejects.toMatchObject({ reason: 'not-registered' })
  })
})
