import { cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { gradeFixture } from '../src/grade-fixture.ts'
import { loadFixture } from '../src/load-fixture.ts'
import { runFixture } from '../src/run-fixture.ts'
import { fakeGradingContext } from './fake-grader.ts'
import { fakeHarness } from './fake-harness.ts'
import { idleHost, loadGreet, noSeal, TASKS } from './harness-fixtures.ts'

let work = ''

const context = { ...fakeGradingContext(), seal: noSeal, host: idleHost }

/**
 * Copies the synthetic greet fixture, with a script in its checks folder, and runs it once.
 *
 * @param name - The copy's folder, under the test's work folder.
 * @returns The copy and the folder its runs went to.
 */
async function registeredCopy(name: string): Promise<{ fixtureDir: string; runsDir: string }> {
  const fixtureDir = join(work, name, 'synthetic-greet')
  const runsDir = join(work, name, 'runs')
  await cp(join(TASKS, 'synthetic-greet'), fixtureDir, { recursive: true })
  await mkdir(join(fixtureDir, 'checks'))
  await writeFile(join(fixtureDir, 'checks', 'greets.sh'), 'sh greet.sh | grep -q Hello\n')
  const { condition } = await loadGreet()
  const fixture = await loadFixture(fixtureDir, context.exec)
  await runFixture(
    { fixture, condition, harness: fakeHarness, tier: 'standard', effort: 'medium', runsDir },
    context,
  )
  return { fixtureDir, runsDir }
}

beforeAll(async () => {
  work = await mkdtemp(join(tmpdir(), 'evals-registration-'))
})

afterAll(async () => {
  await rm(work, { recursive: true, force: true })
})

describe('pre-registration', () => {
  it('grades runs made under the fixture’s rubric and checks', async () => {
    const { fixtureDir, runsDir } = await registeredCopy('unchanged')
    const { scorecard } = await gradeFixture(
      await loadFixture(fixtureDir, context.exec),
      runsDir,
      context,
    )
    expect(scorecard.cohorts.length).toBeGreaterThan(0)
  })

  it.each([
    ['its rubric changed', 'rubric.md'],
    ['a script in its checks folder changed', 'checks/greets.sh'],
    ['a script was added to its checks folder', 'checks/nested/new.sh'],
  ])('refuses a fixture when %s after its first run', async (_, file) => {
    const { fixtureDir, runsDir } = await registeredCopy(file.replaceAll('/', '-'))
    await mkdir(join(fixtureDir, file, '..'), { recursive: true })
    await writeFile(join(fixtureDir, file), 'exit 0\n')
    await expect(
      gradeFixture(await loadFixture(fixtureDir, context.exec), runsDir, context),
    ).rejects.toMatchObject({ reason: 'not-registered' })
  })
})
