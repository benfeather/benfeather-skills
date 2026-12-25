import { cp, mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { EvalsError } from '../src/evals-error.ts'
import { gradeFixture } from '../src/grade-fixture.ts'
import { type Fixture, loadFixture } from '../src/load-fixture.ts'
import { fakeGrader, fakeGradingContext, inProcessExec, prefer } from './fake-grader.ts'
import { type FakeRun, writeFakeRuns } from './fake-runs.ts'
import { GREET_FIX, TASKS } from './harness-fixtures.ts'

let work = ''
let fixture: Fixture | undefined
let asked = 0

const context = fakeGradingContext(
  () =>
    fakeGrader((prompt) => {
      asked += 1
      return prefer(prompt)
    }),
  undefined,
  inProcessExec,
)

/**
 * Records a finished run of `none` beside a run of `mine`, and grades them.
 *
 * @param name - Their folder, under the test's work folder.
 * @param mine - How the run of `mine` ended.
 * @param graded - The fixture as it stands when they are graded.
 * @returns What grading threw, or undefined when it graded them.
 */
async function gradedBeside(
  name: string,
  mine: Pick<FakeRun, 'diff' | 'exitCode'>,
  graded = fixture!,
): Promise<unknown> {
  const runsDir = join(work, name)
  await writeFakeRuns(runsDir, fixture!, [
    { condition: 'none', diff: GREET_FIX },
    { condition: 'mine', ...mine },
  ])
  asked = 0
  return gradeFixture(graded, runsDir, context).then(
    () => undefined,
    (error: unknown) => error,
  )
}

beforeAll(async () => {
  work = await mkdtemp(join(tmpdir(), 'evals-failed-runs-'))
  const dir = join(work, 'synthetic-greet')
  await cp(join(TASKS, 'synthetic-greet'), dir, { recursive: true })
  fixture = await loadFixture(dir, inProcessExec)
})

afterAll(async () => {
  await rm(work, { recursive: true, force: true })
})

describe('grading a folder that holds a failed run', () => {
  it('refuses one that left no change, naming it and what to do, and asks no grader', async () => {
    const error = await gradedBeside('killed', { diff: '', exitCode: 1 })
    const folders = await readdir(join(work, 'killed', 'synthetic-greet'))
    expect(error).toBeInstanceOf(EvalsError)
    expect(error).toMatchObject({ reason: 'failed-run' })
    expect(String(error)).toContain(folders.find((folder) => folder.endsWith('-mine')))
    expect(String(error)).not.toContain(folders.find((folder) => folder.endsWith('-none')))
    expect(String(error)).toMatch(/move .* make .* again/iu)
    expect(asked).toBe(0)
  })

  it('names it even when the fixture has changed since', async () => {
    const changed = { ...fixture!, rubric: 'Another rubric.' }
    const error = await gradedBeside('changed', { diff: '', exitCode: 1 }, changed)
    expect(error).toMatchObject({ reason: 'failed-run' })
  })

  it('grades one that failed after changing something', async () => {
    expect(await gradedBeside('late', { diff: GREET_FIX, exitCode: 1 })).toBeUndefined()
  })

  it('grades one that finished and changed nothing', async () => {
    expect(await gradedBeside('idle', { diff: '', exitCode: 0 })).toBeUndefined()
  })
})
