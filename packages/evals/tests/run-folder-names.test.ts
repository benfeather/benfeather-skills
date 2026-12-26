import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { readRuns } from '../src/read-runs.ts'
import { runFixture } from '../src/run-fixture.ts'
import { fakeHarness } from './fake-harness.ts'
import { greetContext } from './greet-run.ts'
import { loadGreet } from './harness-fixtures.ts'

let runsDir = ''

beforeEach(async () => {
  runsDir = await mkdtemp(join(tmpdir(), 'evals-runs-'))
})

afterEach(async () => {
  await rm(runsDir, { recursive: true, force: true })
})

/**
 * Runs the greet fixture once under one condition.
 *
 * @param startedAt - When the run starts, ISO 8601.
 * @returns The run folder's name.
 */
async function runAt(startedAt: string): Promise<string> {
  const { fixture, condition } = await loadGreet()
  const { dir } = await runFixture(
    { fixture, condition, harness: fakeHarness, tier: 'standard', effort: 'medium', runsDir },
    { ...greetContext, now: () => new Date(startedAt) },
  )
  return basename(dir)
}

describe('run folder names', () => {
  it('keep every run started in the same millisecond, in the order runs started', async () => {
    const instant = '2026-12-07T01:02:03.004Z'
    const [before, after, ...together] = await Promise.all([
      runAt('2026-12-07T01:02:03.003Z'),
      runAt('2026-12-07T01:02:03.005Z'),
      runAt(instant),
      runAt(instant),
      runAt(instant),
    ])
    expect(new Set(together).size).toBe(3)
    for (const name of together)
      expect(name).toMatch(/^2026-12-07T01-02-03\.004\d*Z-fake-greeting-style$/u)
    const inOrder = [before, ...together.toSorted(), after]
    expect(inOrder.toSorted()).toEqual(inOrder)
    const read = await readRuns(join(runsDir, 'synthetic-greet'))
    expect(read.map(({ id }) => id)).toEqual(inOrder)
  })
})
