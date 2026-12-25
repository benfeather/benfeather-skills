import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { gradeFixture } from '../src/grade-fixture.ts'
import { readRuns } from '../src/read-runs.ts'
import { recheck } from '../src/recheck.ts'
import { greetContext as context } from './greet-run.ts'
import { declareCounts, misreadingFixture } from './kept-fixture.ts'
import { STRAYED } from './strays.ts'

let work = ''

beforeAll(async () => {
  work = await mkdtemp(join(tmpdir(), 'evals-recount-'))
})

afterAll(async () => {
  await rm(work, { recursive: true, force: true })
})

/**
 * Reads what each pass over each run counted.
 *
 * @param runsDir - Where run folders go.
 * @returns For each run, whether the first count happened, by pass.
 */
async function countedIn(runsDir: string): Promise<(boolean | null | undefined)[][]> {
  const runs = await readRuns(join(runsDir, 'synthetic-greet'))
  return runs.map(({ checks }) => checks.map(({ counts }) => counts?.[0]?.happened))
}

describe('a fixture’s behaviour counts', () => {
  it('are made on recorded runs by a recheck once declared, which then grade', async () => {
    const kept = await misreadingFixture(work, 'declared')
    const before = await gradeFixture(await kept.read(), kept.runsDir, context)
    const fixture = await declareCounts(kept, [STRAYED])
    await expect(gradeFixture(fixture, kept.runsDir, context)).rejects.toMatchObject({
      reason: 'not-registered',
    })
    const { rechecks } = await recheck(fixture, kept.runsDir, context)
    expect(rechecks[0]?.amendment).toEqual({
      from: before.scorecard.registration,
      checks: [],
      files: [],
      counts: [STRAYED.name],
    })
    expect(await countedIn(kept.runsDir)).toEqual([
      [undefined, false],
      [undefined, false],
    ])
    const after = await gradeFixture(fixture, kept.runsDir, context)
    expect(after.scorecard.cohorts[0]?.judgements).toEqual(before.scorecard.cohorts[0]?.judgements)
    expect(after.report).toContain(STRAYED.name)
  })

  it('are amended by a recheck when a definition misread the runs, which names what changed', async () => {
    const kept = await misreadingFixture(work, 'amended')
    await kept.rerun(await declareCounts(kept, [{ ...STRAYED, changedOutside: ['docs/'] }]))
    await gradeFixture(await kept.read(), kept.runsDir, context)
    const fixture = await declareCounts(kept, [STRAYED])
    const { rechecks } = await recheck(fixture, kept.runsDir, context)
    expect(await countedIn(kept.runsDir)).toEqual([
      [true, false],
      [true, false],
    ])
    expect(rechecks[0]?.amendment?.counts).toEqual([STRAYED.name])
    expect(rechecks[0]?.changedCounts).toMatchObject([
      { count: STRAYED.name, happened: false },
      { count: STRAYED.name, happened: false },
    ])
  })

  it('can’t hide a changed rubric from a recheck', async () => {
    const kept = await misreadingFixture(work, 'rubric')
    await kept.edit('rubric.md', 'Judge by length.\n')
    const fixture = await declareCounts(kept, [STRAYED])
    await expect(recheck(fixture, kept.runsDir, context)).rejects.toMatchObject({
      reason: 'not-registered',
    })
  })
})
