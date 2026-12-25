import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { gradeFixture } from '../src/grade-fixture.ts'
import { RUN_FILES } from '../src/run-record.ts'
import { countedGreet, startsOf } from './check-counter.ts'
import { takingTurns } from './fake-harness.ts'
import { writeFakeRuns } from './fake-runs.ts'
import { greetContext as context, runGreet } from './greet-run.ts'

type Graded = Awaited<ReturnType<typeof gradeFixture>>

let work = ''

/**
 * Lists each run's check results in a scorecard.
 *
 * @param graded - The graded fixture, holding the scorecard.
 * @returns The results by run.
 */
function resultsIn(graded: Graded): unknown {
  return graded.scorecard.cohorts.flatMap(({ conditions }) =>
    conditions.flatMap(({ checks }) => checks),
  )
}

beforeAll(async () => {
  work = await mkdtemp(join(tmpdir(), 'evals-check-once-'))
})

afterAll(async () => {
  await rm(work, { recursive: true, force: true })
})

describe('a run’s checks', () => {
  it('start once, when the run ends, and every scorecard reports what they found', async () => {
    const { fixture, log, runsDir } = await countedGreet(work, 'new-run')
    await runGreet(fixture, runsDir)
    expect(await startsOf(log)).toBe(1)
    const first = await gradeFixture(fixture, runsDir, context)
    const second = await gradeFixture(fixture, runsDir, context)
    expect(await startsOf(log)).toBe(1)
    expect(resultsIn(first)).toMatchObject([
      { results: fixture.checks.map(({ name }) => ({ name, passed: true })) },
    ])
    expect(resultsIn(second)).toEqual(resultsIn(first))
  })

  it('are replayed once and stored for a run recorded without them', async () => {
    const { fixture, log, runsDir } = await countedGreet(work, 'old-runs')
    await writeFakeRuns(runsDir, fixture, [
      { condition: 'none', diff: '' },
      { condition: 'ours', diff: '' },
    ])
    const first = await gradeFixture(fixture, runsDir, context)
    expect(await startsOf(log)).toBe(2)
    const second = await gradeFixture(fixture, runsDir, context)
    expect(await startsOf(log)).toBe(2)
    expect(resultsIn(second)).toEqual(resultsIn(first))
  })

  it('are the same in two scorecards made at once, though a check answers differently each time', async () => {
    const { fixture, runsDir } = await countedGreet(work, 'at-once')
    const flips = { name: 'passes once', run: `mkdir '${join(work, 'taken')}'` }
    const flaky = { ...fixture, checks: [flips] }
    await writeFakeRuns(runsDir, flaky, [{ condition: 'none', diff: '' }])
    const [one, other] = await Promise.all([
      gradeFixture(flaky, runsDir, context),
      gradeFixture(flaky, runsDir, context),
    ])
    expect(resultsIn(one)).toEqual(resultsIn(other))
  })

  it('are not run for a trigger run, whose work was cut short', async () => {
    const { fixture, log, runsDir } = await countedGreet(work, 'trigger')
    await runGreet(fixture, runsDir, { harness: takingTurns(5), maxTurns: 1 })
    expect(await startsOf(log)).toBe(0)
  })
  it('don’t run on scripts edited while the agent worked, and the run is still recorded', async () => {
    const { fixture, log, runsDir } = await countedGreet(work, 'edited')
    const registered = { ...fixture, checkFiles: { 'greets.sh': 'its digest when it was read' } }
    await expect(runGreet(registered, runsDir)).rejects.toMatchObject({ reason: 'not-registered' })
    expect(await startsOf(log)).toBe(0)
    const [run = ''] = await readdir(join(runsDir, fixture.name))
    const files = await readdir(join(runsDir, fixture.name, run))
    expect(files).toContain(RUN_FILES.record)
    expect(files).not.toContain(RUN_FILES.checks)
  })

  it.each([
    ['malformed', (file: string) => writeFile(file, '{"results": []}')],
    ['unreadable', (file: string) => mkdir(file)],
  ])('refuse a run whose record of them is %s, rather than run again', async (name, spoil) => {
    const { fixture, runsDir } = await countedGreet(work, name)
    const { dir } = await runGreet(fixture, runsDir)
    const file = join(dir, RUN_FILES.checks)
    await rm(file)
    await spoil(file)
    await expect(gradeFixture(fixture, runsDir, context)).rejects.toMatchObject({
      reason: 'bad-run',
    })
  })
})
