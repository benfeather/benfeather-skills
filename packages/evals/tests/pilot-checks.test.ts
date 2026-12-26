import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { formatPilot } from '../src/format-pilot.ts'
import type { Fixture } from '../src/load-fixture.ts'
import { writeFakeRuns } from './fake-runs.ts'
import { oneCheckGreet, PLAIN, piloting, recordResults } from './piloting.ts'
import { STRAYED } from './strays.ts'

let work = ''
let greet: Fixture | undefined

beforeAll(async () => {
  work = await mkdtemp(join(tmpdir(), 'evals-pilot-checks-'))
  greet = await oneCheckGreet()
})

afterAll(async () => {
  await rm(work, { recursive: true, force: true })
})

describe('a pilot’s checks and counts', () => {
  it.each([
    ['flagged when every run passes', [true, true, true], 3, true],
    ['not flagged when none does', [false, false, false], 0, false],
    ['not flagged when some do', [true, false, true], 2, false],
  ])('are %s', async (name, passes, passed, flagged) => {
    const given = { fixture: greet!, runsDir: join(work, name) }
    await writeFakeRuns(given.runsDir, greet!, [PLAIN, PLAIN, PLAIN])
    await recordResults({ ...given, passes })
    const result = await piloting({ ...given, changes: { count: 3 } })
    expect(result.checks).toEqual([{ name: greet!.checks[0]?.name, passed, runs: 3 }])
    expect(result.flagged).toBe(flagged)
  })

  it.each([
    { name: 'flagged when every run does the same', did: [false, false, false], flagged: true },
    { name: 'not flagged when a count varies', did: [true, false, false], flagged: false },
    { name: 'flagged when the runs that tell all agree', did: [true, null, true], flagged: true },
  ])('are $name, all checks passing', async ({ name, did, flagged }) => {
    const fixture = { ...greet!, counts: [STRAYED] }
    const runsDir = join(work, name)
    await writeFakeRuns(runsDir, fixture, [PLAIN, PLAIN, PLAIN])
    await recordResults({ fixture, runsDir, passes: [true, true, true], did })
    const result = await piloting({ fixture, runsDir, changes: { count: 3 } })
    expect(result.flagged).toBe(flagged)
  })

  it('are reported as k of n, a run whose log can’t tell apart', async () => {
    const fixture = { ...greet!, counts: [STRAYED] }
    const runsDir = join(work, 'reported')
    await writeFakeRuns(runsDir, fixture, [PLAIN, PLAIN, PLAIN])
    const passes = [true, false, true]
    await recordResults({ fixture, runsDir, passes, did: [true, null, false] })
    const { made, pilots, ...pilot } = await piloting({ fixture, runsDir, changes: { count: 3 } })
    expect(pilot.counts).toEqual([{ name: STRAYED.name, happened: 1, runs: 2, unknown: 1 }])
    const report = formatPilot({ pilot, made, pilots, file: 'pilot-none.json' })
    expect(report).toContain(`| ${greet!.checks[0]?.name} | 2 of 3 |`)
    expect(report).toContain(`| ${STRAYED.name} | 1 of 2 (1 unknown) |`)
  })

  it('leave a fixture that has none unflagged, unless nothing else judges it', async () => {
    const fixture = { ...greet!, checks: [] }
    const runsDir = join(work, 'no-checks')
    await writeFakeRuns(runsDir, fixture, [PLAIN, PLAIN, PLAIN])
    const result = await piloting({ fixture, runsDir, changes: { count: 3 } })
    expect(result).toMatchObject({ checks: [], counts: [], flagged: false })
    const unjudged = await piloting({ fixture, runsDir, changes: { count: 3, judged: false } })
    expect(unjudged.flagged).toBe(true)
  })
})
