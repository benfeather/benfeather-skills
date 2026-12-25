import { appendFile, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { forecast } from '../src/forecast.ts'
import { GRADER_EFFORT } from '../src/judge.ts'
import { JUDGEMENT_LOG_FILE } from '../src/judgement-log.ts'
import type { Fixture } from '../src/load-fixture.ts'
import { type FakeRun, writeFakeRuns } from './fake-runs.ts'
import { GREET_FIX, loadGreet } from './harness-fixtures.ts'

let work = ''
let fixture: Fixture | undefined

/** A judgement as the log keeps it: what it cost, and whether its grader answered. */
interface Logged {
  /** Absent in an entry from before the log kept it. */
  readonly costUsd?: number
  readonly answered?: boolean
}

/**
 * Records runs and judgements of the greet fixture.
 *
 * @param name - Their folder, under the test's work folder.
 * @param runs - The runs.
 * @param judgements - The judgements.
 * @returns The fixture's folder of runs.
 */
async function recorded(
  name: string,
  runs: readonly Omit<FakeRun, 'condition'>[],
  judgements: readonly Logged[] = [],
): Promise<string> {
  const runsDir = join(work, name)
  await writeFakeRuns(
    runsDir,
    fixture!,
    runs.map((run) => ({ condition: 'none', ...run })),
  )
  const dir = join(runsDir, fixture!.name)
  const lines = judgements.map(({ costUsd, answered = true }) =>
    JSON.stringify({
      registration: 'any',
      grader: 'fake',
      a: 'one',
      b: 'other',
      inputDigest: 'digest',
      effort: GRADER_EFFORT,
      verdict: answered
        ? { better: 'A', reason: 'fake' }
        : { better: null, unreadable: 'failed', reason: 'a usage limit' },
      ...(costUsd === undefined ? {} : { usage: { costUsd } }),
    }),
  )
  await appendFile(join(dir, JUDGEMENT_LOG_FILE), lines.map((line) => `${line}\n`).join(''))
  return dir
}

beforeAll(async () => {
  work = await mkdtemp(join(tmpdir(), 'evals-forecast-'))
  ;({ fixture } = await loadGreet())
})

afterAll(async () => {
  await rm(work, { recursive: true, force: true })
})

describe('forecast', () => {
  it('prices runs and judgements at the mean of the recorded ones', async () => {
    const dir = await recorded(
      'both',
      [
        { diff: GREET_FIX, costUsd: 0.1 },
        { diff: GREET_FIX, costUsd: 0.3 },
      ],
      [{ costUsd: 0.01 }, { costUsd: 0.03 }],
    )
    const text = await forecast(dir, { runs: 10, judgements: 50 })
    expect(text).toContain('$2.00')
    expect(text).toContain('$1.00')
    expect(text).toContain('$3.00 in all')
  })

  it('leaves out what a usage limit stopped, which cost nothing', async () => {
    const dir = await recorded(
      'stopped',
      [
        { diff: GREET_FIX, costUsd: 0.2 },
        { diff: '', exitCode: 1, costUsd: 0 },
      ],
      [{ costUsd: 0.02 }, { costUsd: 0, answered: false }],
    )
    expect(await forecast(dir, { runs: 10, judgements: 50 })).toContain('$3.00 in all')
  })

  it('prices one of the two alone when nothing of the other is left', async () => {
    const dir = await recorded('runs-only', [{ diff: GREET_FIX, costUsd: 0.2 }])
    expect(await forecast(dir, { runs: 5, judgements: 0 })).toMatch(/\$1\.00/u)
    expect(await forecast(dir, { runs: 5, judgements: 0 })).not.toContain('judgement')
  })

  it('prices judgements alone, by those whose cost was kept', async () => {
    const dir = await recorded('ungraded', [], [{ costUsd: 0.02 }, {}])
    const text = await forecast(dir, { runs: 0, judgements: 50 })
    expect(text).toContain('$1.00 in all')
    expect(text).not.toContain('runs')
  })

  it('says what it can’t price, and gives no total', async () => {
    const dir = await recorded('unjudged', [{ diff: GREET_FIX, costUsd: 0.2 }])
    const text = await forecast(dir, { runs: 5, judgements: 9 })
    expect(text).toContain('$1.00')
    expect(text).toMatch(/9 judgements, at an unknown cost/u)
    expect(text).not.toContain('in all')
  })

  it('prices nothing for a fixture with no runs yet', async () => {
    const text = await forecast(join(work, 'nowhere'), { runs: 5, judgements: 9 })
    expect(text).not.toContain('$')
    expect(text).toMatch(/5 runs, at an unknown cost/u)
  })

  it('names the conditions that set the price, which may not be those left to run', async () => {
    const dir = await recorded('named', [{ diff: GREET_FIX, costUsd: 0.2 }])
    expect(await forecast(dir, { runs: 5, judgements: 0 })).toContain('none 1')
  })

  it('refuses a folder that holds something else', async () => {
    await recorded('other', [{ diff: GREET_FIX }])
    await expect(forecast(join(work, 'other'), { runs: 1, judgements: 0 })).rejects.toMatchObject({
      reason: 'bad-run',
    })
  })
})
