import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import type { Activation } from '../src/activation-log.ts'
import { readRuns } from '../src/read-runs.ts'
import { type ConditionSummary, summarise } from '../src/scorecard.ts'
import { writeFakeRuns } from './fake-runs.ts'
import { loadGreet } from './harness-fixtures.ts'

const OPENED: Activation = { skill: 'tdd', file: 'SKILL.md', tool: 'Bash' }
const UNKNOWN: Activation = { skill: null, file: '~/.claude/skills/$s/SKILL.md', tool: 'Bash' }
const NOT_HELD: Activation = { skill: 'start', file: 'SKILL.md', tool: 'Skill' }

let work = ''

afterEach(async () => {
  await rm(work, { recursive: true, force: true })
})

/**
 * Records runs of a condition holding the `tdd` skill, reads them back and summarises them.
 *
 * @param logs - Each run's activation log.
 * @returns The condition's summary.
 */
async function summaryOf(logs: readonly (readonly Activation[])[]): Promise<ConditionSummary> {
  work = await mkdtemp(join(tmpdir(), 'evals-activation-'))
  const { fixture } = await loadGreet()
  const runs = logs.map((activation) => ({
    condition: 'mine',
    diff: '',
    skills: ['tdd'],
    activation,
  }))
  await writeFakeRuns(work, fixture, runs)
  const read = await readRuns(join(work, fixture.name))
  return summarise(
    read.map((run) => ({ run, checks: [] })),
    [],
  )[0]!
}

describe('a condition’s activation rate', () => {
  it('leaves an unknown run out of both sides, and counts it', async () => {
    expect(await summaryOf([[OPENED], [], [UNKNOWN]])).toMatchObject({
      activationRate: 0.5,
      unknownActivations: 1,
    })
  })

  it('counts a run that opened a skill as activated, whatever else its log holds', async () => {
    expect(await summaryOf([[UNKNOWN, OPENED, NOT_HELD]])).toMatchObject({
      activationRate: 1,
      unknownActivations: 0,
    })
  })

  it('counts no run for a skill its condition lacks', async () => {
    expect(await summaryOf([[NOT_HELD]])).toMatchObject({
      activationRate: 0,
      unknownActivations: 0,
    })
  })

  it('is null when every run is unknown', async () => {
    expect(await summaryOf([[UNKNOWN], [UNKNOWN]])).toMatchObject({
      activationRate: null,
      unknownActivations: 2,
    })
  })
})
