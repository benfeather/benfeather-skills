import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import type { ConditionChoice } from '../src/build-condition.ts'
import type { Fixture } from '../src/load-fixture.ts'
import { recordedName, runMaker } from '../src/make-pilot-runs.ts'
import { fakeHarness, running } from './fake-harness.ts'
import { greetContext } from './greet-run.ts'
import { CONDITIONS, loadGreet } from './harness-fixtures.ts'

const STYLE = join(CONDITIONS, 'greeting-style')

let work = ''
let greet: Fixture | undefined

beforeAll(async () => {
  work = await mkdtemp(join(tmpdir(), 'evals-make-pilot-'))
  const { fixture } = await loadGreet()
  greet = fixture
})

afterAll(async () => {
  await rm(work, { recursive: true, force: true })
})

/** A choice of condition with nothing planted. */
const styled: ConditionChoice = { condition: STYLE, plant: [] }

/**
 * A clock a second later each time it is read, so no two runs share a folder.
 *
 * @returns The clock.
 */
function steppedClock(): () => Date {
  let seconds = 0
  return () => {
    seconds += 1
    return new Date(Date.UTC(2026, 11, 7, 0, 0, seconds))
  }
}

/** A maker under test. */
interface Making {
  readonly makeRuns: ReturnType<typeof runMaker>
  /** What it notified so far. */
  readonly lines: readonly string[]
  /** Lists the run folders it made. */
  readonly runs: () => Promise<string[]>
}

/**
 * Makes runs of the greet fixture under the one-skill condition.
 *
 * @param name - Their runs folder, under the test's work folder.
 * @param harness - The harness whose agent runs.
 * @param sealed - Whether this machine can seal it.
 * @returns The maker, the folder and the lines it notified.
 */
function making(name: string, harness: typeof fakeHarness, sealed = false): Making {
  const runsDir = join(work, name)
  const lines: string[] = []
  const makeRuns = runMaker(styled, {
    fixture: greet!,
    runsDir,
    context: {
      ...greetContext,
      now: steppedClock(),
      seal: sealed ? ({ exec }) => Promise.resolve({ exec }) : greetContext.seal,
    },
    harnessNamed: () => harness,
    notify: (line) => {
      lines.push(line)
    },
  })
  const runs = async (): Promise<string[]> => (await readdir(join(runsDir, greet!.name))).toSorted()
  return { makeRuns, lines, runs }
}

describe('recordedName', () => {
  it.each([
    ['a built condition', { condition: 'none', plant: [] }, 'none'],
    ['a condition folder', { condition: STYLE, plant: [] }, 'greeting-style'],
    ['a named build', { condition: 'ours', as: 'current', plant: [] }, 'current'],
    ['a planted skill', { condition: 'none', plant: ['some/canary'] }, 'none+canary'],
  ])('is what the runs of %s are recorded under', (_, choice, name) => {
    expect(recordedName(choice)).toBe(name)
  })
})

describe('runMaker', () => {
  it('makes that many runs of the condition, saying how each ended', async () => {
    const { makeRuns, lines, runs } = making('makes', fakeHarness, true)
    await makeRuns(2, {})
    const made = await runs()
    expect(made).toHaveLength(2)
    expect(made.every((run) => run.endsWith(`-${recordedName(styled)}`))).toBe(true)
    for (const [place, run] of made.entries()) expect(lines[place]).toContain(`${run}: completed`)
  })

  it('stops at a run whose agent failed, rather than pay for more', async () => {
    const { makeRuns, lines, runs } = making('fails', running('exit 1'))
    await expect(makeRuns(3, { tier: 'fast', effort: 'low' })).rejects.toMatchObject({
      reason: 'bad-run',
    })
    expect(await runs()).toHaveLength(1)
    expect(lines.join('\n')).toContain('not sealed: ')
  })

  it('refuses to join runs of a model the tier no longer names', async () => {
    const { makeRuns, runs } = making('moved', fakeHarness)
    await expect(makeRuns(1, { tier: 'fast', model: 'older-fast' })).rejects.toMatchObject({
      reason: 'many-cohorts',
    })
    await expect(runs()).rejects.toThrow('ENOENT')
  })
})
