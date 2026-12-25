import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { gradeFixture } from '../src/grade-fixture.ts'
import { readRuns } from '../src/read-runs.ts'
import { writeFakeRuns } from './fake-runs.ts'
import { greetContext as context, runGreet } from './greet-run.ts'
import { GREET_FIX, loadGreet } from './harness-fixtures.ts'
import { STRAYED, STRAYS } from './strays.ts'

let work = ''

beforeAll(async () => {
  work = await mkdtemp(join(tmpdir(), 'evals-counted-'))
})

afterAll(async () => {
  await rm(work, { recursive: true, force: true })
})

describe('a fixture’s behaviour counts', () => {
  it('are made when a run ends, and stored with it', async () => {
    const { fixture } = await loadGreet()
    const skill = { name: 'opened its skill', better: 'more', openedSkill: 'shell-style' } as const
    const runsDir = join(work, 'ends')
    await runGreet({ ...fixture, counts: [skill, STRAYED] }, runsDir)
    const [run] = await readRuns(join(runsDir, fixture.name))
    expect(run?.checks.map(({ counts }) => counts)).toEqual([
      [
        { name: skill.name, happened: true },
        { name: STRAYED.name, happened: false },
      ],
    ])
  })

  it('are reported for every pair of conditions, and leave the score and the grader’s input as they were', async () => {
    const { fixture } = await loadGreet()
    const strays = { condition: 'mine', diff: STRAYS }
    const keeps = { condition: 'none', diff: GREET_FIX }
    const runs = [keeps, strays, keeps, strays, keeps, strays]
    const graded = async (name: string, counts: readonly (typeof STRAYED)[]) => {
      const runsDir = join(work, name)
      const counted = { ...fixture, counts }
      await writeFakeRuns(runsDir, counted, runs)
      return gradeFixture(counted, runsDir, context)
    }
    const plain = await graded('plain', [])
    const counted = await graded('counted', [STRAYED])
    const [was] = plain.scorecard.cohorts
    const [now] = counted.scorecard.cohorts
    expect(now?.counts).toEqual([
      {
        name: STRAYED.name,
        better: 'fewer',
        pair: [
          { condition: 'mine', happened: 3, runs: 3, unknown: 0 },
          { condition: 'none', happened: 0, runs: 3, unknown: 0 },
        ],
        ahead: 'none',
        p: 0.1,
      },
    ])
    expect(counted.report).toContain(`${STRAYED.name}, mine against none: 3 of 3 against 0 of 3`)
    expect({ ...now, counts: undefined }).toEqual({ ...was, counts: undefined })
    expect(was).not.toHaveProperty('counts')
  })

  it('stand as first made: a scorecard reads them, and makes them only for a run without', async () => {
    const { fixture } = await loadGreet()
    const log = join(work, 'starts.log')
    await writeFile(log, '')
    const counts = [{ name: 'counts its starts', better: 'more', run: `echo >> '${log}'` }] as const
    const counted = { ...fixture, counts }
    const runsDir = join(work, 'once')
    await writeFakeRuns(runsDir, counted, [{ condition: 'none', diff: '' }])
    await gradeFixture(counted, runsDir, context)
    await gradeFixture(counted, runsDir, context)
    expect(await readFile(log, 'utf8')).toBe('\n')
  })
})
