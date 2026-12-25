import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { gradeFixture } from '../src/grade-fixture.ts'
import { readRuns } from '../src/read-runs.ts'
import { recheckCommand } from '../src/recheck-command.ts'
import { recheck } from '../src/recheck.ts'
import { answering, type Reply, USAGE_LIMIT } from './fake-grader.ts'
import { GREETS, type KeptFixture, misreadingFixture } from './kept-fixture.ts'

const QUESTION = 'Does it greet by name?'

/** A run's replies when its answer is yes, or no, with no doubt. */
const [YES, NO] = [[{ no: [] }, { no: [] }] as const, [{ no: [1] }, { no: [1] }] as const]

let work = ''

/**
 * Puts one asked check in the place of a fixture's checks, and commits it.
 *
 * @param kept - The fixture.
 * @param question - What it asks about `greet.sh`.
 */
async function ask(kept: KeptFixture, question = QUESTION): Promise<void> {
  const { repo, commit, keep } = await kept.read()
  const checks = [{ name: GREETS, of: 'greet.sh', ask: [question] }]
  await kept.edit('fixture.json', JSON.stringify({ repo, commit, keep, checks }))
}

/**
 * Makes two runs of a fixture whose one check is asked.
 *
 * @param name - The fixture's folder, under the test's work folder.
 * @returns The fixture.
 */
async function askedFixture(name: string): Promise<KeptFixture> {
  const kept = await misreadingFixture(work, name)
  await ask(kept)
  await kept.rerun(await kept.read())
  return kept
}

/**
 * Grades a fixture's runs, its asked checks getting these replies in turn.
 *
 * @param kept - The fixture.
 * @param replies - The replies.
 * @returns How often a check was asked.
 */
async function grade(kept: KeptFixture, replies: readonly Reply[]): Promise<number> {
  const { context, inputs } = answering(replies)
  await gradeFixture(await kept.read(), kept.runsDir, context)
  return inputs.length
}

/**
 * Reads what each run's checks found, every pass of them.
 *
 * @param kept - The fixture.
 * @returns The results, by run and pass.
 */
async function recorded(kept: KeptFixture): Promise<unknown[]> {
  const runs = await readRuns(join(kept.runsDir, 'synthetic-greet'))
  return runs.map(({ checks }) => checks.map(({ results }) => results))
}

beforeAll(async () => {
  work = await mkdtemp(join(tmpdir(), 'evals-asked-'))
})

afterAll(async () => {
  await rm(work, { recursive: true, force: true })
})

describe('an asked check’s result', () => {
  it('is asked for once and stored with the run, split and all, for every later scorecard', async () => {
    const kept = await askedFixture('once')
    expect(await grade(kept, [...YES, { no: [1] }, { no: [] }, { no: [1] }])).toBe(5)
    expect(await recorded(kept)).toMatchObject([
      [[{ passed: true, answers: [{ question: QUESTION, yes: 2, no: 0 }] }]],
      [[{ passed: false, answers: [{ question: QUESTION, yes: 1, no: 2 }] }]],
    ])
    expect(await grade(kept, [])).toBe(0)
  })

  it('isn’t recorded when the grader fails, and the next scorecard asks again', async () => {
    const kept = await askedFixture('failed')
    const limit = { fails: USAGE_LIMIT }
    await expect(grade(kept, [...YES, limit, limit])).rejects.toMatchObject({
      reason: 'grader-failed',
    })
    expect(await recorded(kept)).toMatchObject([[[{ passed: true }]], []])
    expect(await grade(kept, YES)).toBe(2)
  })

  it('stands under its question: a reworded one refuses the runs until recheck asks it', async () => {
    const kept = await askedFixture('reworded')
    await grade(kept, [...NO, ...NO])
    await ask(kept, 'Does it say hello by name?')
    await expect(grade(kept, [])).rejects.toMatchObject({ reason: 'not-registered' })

    const { context, inputs } = answering([...YES, ...NO])
    const { rechecks } = await recheck(await kept.read(), kept.runsDir, context)
    expect(inputs[0]).toContain('Does it say hello by name?')
    expect(rechecks).toMatchObject([
      { amendment: { checks: [GREETS], files: [] }, changed: [{ check: GREETS, passed: true }] },
    ])
    expect(await recorded(kept)).toMatchObject([
      [[{ passed: false }], [{ passed: true }]],
      [[{ passed: false }], [{ passed: false }]],
    ])
    expect(await grade(kept, [])).toBe(0)
  })

  it('takes over from a command check that misread the outcome', async () => {
    const kept = await misreadingFixture(work, 'from-command')
    await grade(kept, [])
    await ask(kept)
    const { context } = answering([...YES, ...YES])
    const report = await recheckCommand((await kept.read()).dir, kept.runsDir, context)
    expect(report).toContain(`now passes "${GREETS}"`)
    expect(await recorded(kept)).toMatchObject([
      [[{ exitCode: 1 }], [{ answers: [{ yes: 2 }] }]],
      [[{ exitCode: 1 }], [{ answers: [{ yes: 2 }] }]],
    ])
  })
})
