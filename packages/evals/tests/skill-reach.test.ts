import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import type { Activation } from '../src/activation-log.ts'
import { reachText } from '../src/format-reach.ts'
import { readRuns } from '../src/read-runs.ts'
import { type SkillReach, skillReach } from '../src/skill-reach.ts'
import { writeFakeRuns } from './fake-runs.ts'
import { loadGreet } from './harness-fixtures.ts'

const SKILLS = ['ours:start', 'ours:tdd', 'ours:verify']

/** The line a cohort gives its skill conditions, as `--instruct` takes it. */
const LINE = 'Begin by loading the `start` skill: read `~/.claude/skills/ours:start/SKILL.md`.'

let work = ''

afterEach(async () => {
  await rm(work, { recursive: true, force: true })
})

/**
 * A skill's opening, as a run's log lists it.
 *
 * @param skill - The skill, or null for a path that couldn't be told.
 * @param tool - What opened it.
 * @returns The entry.
 */
function open(skill: string | null, tool = 'Bash'): Activation {
  return { skill, file: 'SKILL.md', tool }
}

/**
 * Records runs, reads them back and says how their skills were reached.
 *
 * @param runs - Each run's instructions and the skills it opened.
 * @param skills - The condition's skills.
 * @returns The reach.
 */
async function reachOf(
  runs: readonly { instructions: string; activation: readonly Activation[] }[],
  skills: readonly string[] = SKILLS,
): Promise<SkillReach | null> {
  work = await mkdtemp(join(tmpdir(), 'evals-reach-'))
  const { fixture } = await loadGreet()
  await writeFakeRuns(
    work,
    fixture,
    runs.map((run) => ({ condition: 'mine', diff: '', skills, ...run })),
  )
  return skillReach(await readRuns(join(work, fixture.name)))
}

describe('how a condition’s skills were reached', () => {
  it('tells the skills its instructions name from those its agents opened by themselves', async () => {
    const reach = await reachOf([
      { instructions: LINE, activation: [open('ours:start'), open('ours:tdd')] },
      { instructions: LINE, activation: [open('ours:start'), open('ours:start')] },
      { instructions: LINE, activation: [] },
    ])
    expect(reach).toEqual({
      briefed: [{ skill: 'ours:start', opened: 2, runs: 3 }],
      unprompted: [{ skill: 'ours:tdd', opened: 1, runs: 3 }],
      unknown: 0,
    })
    expect(reachText(reach!)).toBe(
      'briefed to open ours:start (2 of 3 runs); opened by themselves ours:tdd (1 of 3 runs)',
    )
  })

  it('calls no skill briefed for an ordinary word that is also its name', async () => {
    const instructions = 'Before you start, verify the build with tdd-like care.'
    const reach = await reachOf([{ instructions, activation: [] }])
    expect(reach?.briefed).toEqual([])
    expect(reachText(reach!)).toBe('not briefed, and no run opened one')
  })

  it.each([
    'the `verify` skill',
    '/verify first',
    'load ours:verify.',
    'skills/ours:verify/SKILL.md',
  ])('takes %s as naming the skill', async (instructions) => {
    const reach = await reachOf([{ instructions, activation: [] }])
    expect(reach?.briefed).toEqual([{ skill: 'ours:verify', opened: 0, runs: 1 }])
  })

  it('counts a skill the prompt invoked as briefed', async () => {
    const reach = await reachOf([{ instructions: '', activation: [open('ours:tdd', 'prompt')] }])
    expect(reach?.briefed).toEqual([{ skill: 'ours:tdd', opened: 1, runs: 1 }])
  })

  it('counts briefed and unbriefed runs of one condition apart', async () => {
    const reach = await reachOf([
      { instructions: LINE, activation: [open('ours:start')] },
      { instructions: '', activation: [open('ours:start')] },
      { instructions: '', activation: [] },
    ])
    expect(reach).toMatchObject({
      briefed: [{ skill: 'ours:start', opened: 1, runs: 1 }],
      unprompted: [{ skill: 'ours:start', opened: 1, runs: 2 }],
    })
  })

  it('says how many runs may have opened more than their log can tell', async () => {
    const reach = await reachOf([{ instructions: '', activation: [open(null)] }])
    expect(reach?.unknown).toBe(1)
    expect(reachText(reach!)).toContain('1 run opened skill files its log can’t name')
  })

  it('says nothing for a condition with no skills', async () => {
    expect(await reachOf([{ instructions: LINE, activation: [] }], [])).toBeNull()
  })
})
