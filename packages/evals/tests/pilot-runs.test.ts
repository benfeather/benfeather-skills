import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import type { Fixture } from '../src/load-fixture.ts'
import { type FakeRun, writeFakeRuns } from './fake-runs.ts'
import { oneCheckGreet, PLAIN, piloting, type Piloting } from './piloting.ts'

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
  work = await mkdtemp(join(tmpdir(), 'evals-pilot-runs-'))
  greet = await oneCheckGreet()
})

afterAll(async () => {
  await rm(work, { recursive: true, force: true })
})

describe('the runs a pilot makes', () => {
  /**
   * Makes runs a second later than any other the test recorded.
   *
   * @param runsDir - Where they go.
   * @param made - Told what was asked for.
   * @returns The maker.
   */
  const maker =
    (runsDir: string, made: (count: number, like: object) => void) =>
    async (count: number, like: object): Promise<void> => {
      made(count, like)
      await writeFakeRuns(
        runsDir,
        greet!,
        Array.from({ length: count }, () => PLAIN),
        30,
      )
    }

  it('are all of them, under the flags, when none is recorded', async () => {
    const runsDir = join(work, 'none-yet')
    const asked: unknown[] = []
    const makeRuns = maker(runsDir, (...each) => {
      asked.push(each)
    })
    const result = await piloting({
      fixture: greet!,
      runsDir,
      changes: { count: 3, effort: 'medium', makeRuns },
    })
    expect(asked).toMatchObject([[3, { effort: 'medium' }]])
    expect(result.made).toBe(3)
    expect(result.runs).toHaveLength(3)
  })

  it('are only the missing ones, like those recorded', async () => {
    const given = await recorded('some', [PLAIN, PLAIN])
    const asked: unknown[] = []
    const makeRuns = maker(given.runsDir, (...each) => {
      asked.push(each)
    })
    const result = await piloting({ ...given, changes: { count: 3, makeRuns } })
    expect(asked).toMatchObject([
      [1, { harness: 'fake', tier: 'standard', model: 'fake-standard', effort: 'medium' }],
    ])
    expect(result.runs).toHaveLength(3)
  })

  it('are refused when they turn out to be of another condition', async () => {
    const runsDir = join(work, 'misnamed')
    const makeRuns = (): Promise<void> =>
      writeFakeRuns(runsDir, greet!, [{ ...PLAIN, condition: 'other' }])
    await expect(
      piloting({ fixture: greet!, runsDir, changes: { makeRuns } }),
    ).rejects.toMatchObject({
      reason: 'no-runs',
    })
  })

  it('are none under a fixture that changed since the recorded ones', async () => {
    const given = await recorded('changed', [PLAIN])
    const fixture = { ...greet!, rubric: 'Another.' }
    await expect(piloting({ ...given, fixture })).rejects.toMatchObject({
      reason: 'not-registered',
    })
  })
})

describe('runs recorded on several models', () => {
  const mixed = [PLAIN, PLAIN, PLAIN].flatMap((run) => [run, { ...run, harness: 'other' }])

  it('are refused, naming each cohort, until a flag narrows them to one', async () => {
    const given = await recorded('mixed', mixed)
    const refusal = piloting({ ...given, changes: { count: 3 } })
    await expect(refusal).rejects.toMatchObject({ reason: 'many-cohorts' })
    await expect(refusal).rejects.toThrow(/fake-standard.*other-standard/u)
    const result = await piloting({ ...given, changes: { count: 3, harness: 'other' } })
    expect(result).toMatchObject({ harness: 'other', model: 'other-standard', made: 0 })
  })
})
