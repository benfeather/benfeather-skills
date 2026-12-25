import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { predictCohort } from '../src/cohort-size.ts'
import type { Fixture } from '../src/load-fixture.ts'
import { prefer, USAGE_LIMIT } from './fake-grader.ts'
import { type FakeRun, writeFakeRuns } from './fake-runs.ts'
import { GREET_FIX } from './harness-fixtures.ts'
import {
  JUDGEMENT_USD,
  LIKED,
  oneCheckGreet,
  PLAIN,
  piloting,
  type Piloting,
  recordResults,
  RUN_USD,
  SIX,
} from './piloting.ts'

let work = ''
let greet: Fixture | undefined

/**
 * Records runs in a folder of the test's own.
 *
 * @param name - The folder, under the test's work folder.
 * @param runs - The runs.
 * @returns The fixture they ran, and where they went.
 */
async function recorded(
  name: string,
  runs: readonly FakeRun[],
): Promise<Pick<Piloting, 'fixture' | 'runsDir'>> {
  const runsDir = join(work, name)
  await writeFakeRuns(runsDir, greet!, runs)
  return { fixture: greet!, runsDir }
}

beforeAll(async () => {
  work = await mkdtemp(join(tmpdir(), 'evals-pilot-'))
  greet = await oneCheckGreet()
})

afterAll(async () => {
  await rm(work, { recursive: true, force: true })
})

describe('a pilot of recorded runs', () => {
  // The liked runs' effects are 3 × ½ / 6 = ¼ and the others' -¼, which explain every verdict: the runs'
  // mean square is 6 × 6/16 on 5 = 0.45, and their variance 0.45 / 6.
  it('judges every pair once, splits the variance and sizes a cohort from it', async () => {
    let asked = 0
    const given = await recorded('split', SIX)
    const result = await piloting({
      ...given,
      decide: (prompt) => {
        asked += 1
        return prefer(prompt)
      },
    })
    expect(asked).toBe(15)
    expect(result.made).toBe(0)
    expect(result.variance?.runs).toBeCloseTo(0.075, 12)
    expect(result.variance?.rest).toBeCloseTo(0, 12)
    expect(result.allTied).toBe(false)
    // 2 × 0.075 / (0.3 / 5.6)² is 52.3.
    expect(result.recommended).toBe(53)
    const variance = { conditions: [0.075, 0.075], rest: 0 } as const
    for (const size of result.sizes) {
      expect(size.standardError).toBeCloseTo(predictCohort(variance, size.runs).standardError, 12)
    }
  })

  it('says what it cost, and what a cohort of the recommended size would', async () => {
    const given = await recorded('cost', SIX)
    const { cost, forecast, recommended } = await piloting({ ...given, changes: { margin: 1 } })
    expect(cost.usd).toBeCloseTo(6 * RUN_USD + 15 * JUDGEMENT_USD, 12)
    // 2 × 0.075 × 5.6² is 4.7.
    expect(recommended).toBe(5)
    expect(forecast).toMatchObject({ runs: 10, judgements: 25 })
    expect(forecast?.usd).toBeCloseTo(10 * RUN_USD + 25 * JUDGEMENT_USD, 12)
  })

  it('asks for nothing again, and still knows what its judgements cost', async () => {
    const given = await recorded('again', SIX)
    const first = await piloting(given)
    const again = await piloting({ ...given, decide: () => ({ fails: 'asked again' }) })
    expect(again).toEqual(first)
  })

  it('counts the cost of its own judgements alone, among others in the log', async () => {
    const given = await recorded('subset', SIX)
    await piloting(given)
    const { cost } = await piloting({ ...given, changes: { count: 3 } })
    expect(cost.usd).toBeCloseTo(3 * RUN_USD + 3 * JUDGEMENT_USD, 12)
  })

  it('writes its result beside the runs, where a driver reads the size', async () => {
    const given = await recorded('written', SIX)
    const { made: _, ...result } = await piloting(given)
    const text = await readFile(join(given.runsDir, greet!.name, 'pilot-none.json'), 'utf8')
    expect(JSON.parse(text)).toEqual(JSON.parse(JSON.stringify(result)))
  })

  it('recommends no cohort too small for the keep rule to settle', async () => {
    const given = await recorded('alike', [PLAIN, PLAIN, PLAIN, PLAIN])
    const result = await piloting({ ...given, changes: { count: 4 } })
    expect(result).toMatchObject({ allTied: true, variance: { runs: 0, rest: 0 } })
    // 3 each is the fewest whose perfect separation reaches the rule's alpha, 1 in 20.
    expect(result.recommended).toBe(3)
  })

  it('reads the first runs of the condition alone, and no more than asked for', async () => {
    const other = { ...LIKED, condition: 'ours' }
    const given = await recorded('first', [other, PLAIN, PLAIN, PLAIN, LIKED])
    const result = await piloting({ ...given, changes: { count: 3 } })
    expect(result.runs).toHaveLength(3)
    expect(result.runs.every((run) => run.endsWith('-none'))).toBe(true)
    expect(result.variance).toEqual({ runs: 0, rest: 0 })
  })
})

describe('a pilot’s checks', () => {
  it.each([
    ['flagged when every run passes', [true, true, true], 3, 'all-pass'],
    ['flagged when none does', [false, false, false], 0, 'none-pass'],
    ['not flagged when some do', [true, false, true], 2, null],
  ] as const)('are %s', async (name, passes, passed, flag) => {
    const given = await recorded(name, [PLAIN, PLAIN, PLAIN])
    await recordResults(given.fixture, given.runsDir, passes)
    const result = await piloting({ ...given, changes: { count: 3 } })
    expect(result.checks).toEqual([{ name: greet!.checks[0]?.name, passed, runs: 3 }])
    expect(result.flag).toBe(flag)
  })

  it('leave a fixture that has none unflagged', async () => {
    const fixture = { ...greet!, checks: [] }
    const runsDir = join(work, 'no-checks')
    await writeFakeRuns(runsDir, fixture, [PLAIN, PLAIN, PLAIN])
    const result = await piloting({ fixture, runsDir, changes: { count: 3 } })
    expect(result).toMatchObject({ checks: [], flag: null })
  })
})

describe('a pilot whose grader falters', () => {
  it('leaves out the run whose judgement gave no verdict, and splits the rest', async () => {
    const odd = { ...PLAIN, diff: `${GREET_FIX}# odd\n` }
    const given = await recorded('malformed', [PLAIN, LIKED, PLAIN, LIKED, odd])
    const result = await piloting({
      ...given,
      decide: (prompt) => (prompt.includes('# odd') ? { writes: 'no idea' } : prefer(prompt)),
      changes: { count: 5 },
    })
    expect(result.leftOut).toEqual([result.runs[4]])
    // Effects ± 2 × ½ / 4 = ¼: (4 × 4/16 on 3) / 4.
    expect(result.variance?.runs).toBeCloseTo(1 / 12, 12)
    expect(result.stopped).toBeNull()
  })

  it('stops asking a dead grader, and recommends nothing', async () => {
    const given = await recorded('dead', SIX)
    const result = await piloting({ ...given, decide: () => ({ fails: USAGE_LIMIT }) })
    expect(result.cost.judgements).toBe(3)
    expect(result.stopped).toContain(USAGE_LIMIT)
    expect(result).toMatchObject({
      allTied: false,
      variance: null,
      sizes: [],
      recommended: null,
      forecast: null,
    })
  })
})
