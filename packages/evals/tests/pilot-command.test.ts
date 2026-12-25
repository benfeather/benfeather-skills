import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { chosenHarness, UsageError } from '../src/cli-options.ts'
import { pilotCommand, type PilotFlags, type PilotReport } from '../src/pilot-command.ts'
import { inProcessExec, USAGE_LIMIT } from './fake-grader.ts'
import { writeFakeRuns } from './fake-runs.ts'
import { greetContext } from './greet-run.ts'
import { GREET_FIX, loadGreet, TASKS } from './harness-fixtures.ts'

const GREET = join(TASKS, 'synthetic-greet')

/** The event Claude Code starts with, which names the skills it would load. */
const INIT = JSON.stringify({
  type: 'system',
  subtype: 'init',
  skills: [],
  plugins: [],
  mcp_servers: [],
})

let work = ''
let fixture: Awaited<ReturnType<typeof loadGreet>>['fixture'] | undefined

beforeAll(async () => {
  work = await mkdtemp(join(tmpdir(), 'evals-pilot-command-'))
  ;({ fixture } = await loadGreet())
})

afterAll(async () => {
  await rm(work, { recursive: true, force: true })
})

/** What a grader's CLI leaves behind. */
type Left = Awaited<ReturnType<typeof inProcessExec>>

/**
 * What Claude Code prints when a grader gives its verdict as its reply, for 2 cents.
 *
 * @param better - The verdict.
 * @returns It.
 */
const judging = (better: 'A' | 'tie'): Left => ({
  exitCode: 0,
  stdout: [
    INIT,
    JSON.stringify({
      type: 'result',
      subtype: 'success',
      result: JSON.stringify({ better, reason: 'fake' }),
      num_turns: 1,
      total_cost_usd: 0.02,
      usage: {
        input_tokens: 1,
        output_tokens: 1,
        cache_read_input_tokens: 0,
        cache_creation_input_tokens: 0,
      },
    }),
  ].join('\n'),
  stderr: '',
})

/** A grader that ties every pair. */
const TIED = judging('tie')

/** What a grader leaves behind once its usage limit is hit. */
const LIMITED: Left = { exitCode: 1, stdout: `${INIT}\n${USAGE_LIMIT}`, stderr: '' }

/**
 * Pilots four recorded runs of the shipped greet fixture, its default grader's CLI answered in
 * process.
 *
 * @param name - The runs folder, under the test's work folder.
 * @param answer - What the grader's CLI leaves behind each time.
 * @param flags - Flags besides the fixture, the runs and the count.
 * @param failing - The command of a check that every run fails; none by default.
 * @returns What the command gives.
 */
async function command(
  name: string,
  answer: Left,
  flags: Partial<PilotFlags> = {},
  failing = 'no check',
): Promise<PilotReport> {
  const runs = join(work, name)
  const { condition = 'none' } = flags
  const run = { condition, harness: 'claude', diff: GREET_FIX, costUsd: 0.5 }
  await writeFakeRuns(runs, fixture!, [run, run, run, run], condition === 'none' ? 0 : 30)
  const exec: typeof inProcessExec = (line, options) =>
    line[0] === 'claude'
      ? Promise.resolve(answer)
      : line.includes(failing)
        ? Promise.resolve({ exitCode: 1, stdout: '', stderr: '' })
        : inProcessExec(line, options)
  const parentEnv = { PATH: Bun.env['PATH'], CLAUDE_CODE_OAUTH_TOKEN: 'token' }
  return pilotCommand(
    { fixture: GREET, runs, count: '4', plant: [], ...flags },
    {
      context: { ...greetContext, exec, parentEnv },
      harnessNamed: chosenHarness,
      notify: () => {},
    },
  )
}

describe('the pilot command', () => {
  it('reports the checks, the size to use and the costs of recorded runs', async () => {
    const { report, ok } = await command('reports', judging('A'), { margin: '1' })
    expect(ok).toBe(true)
    expect(report).toContain('0 made now')
    expect(report).toContain(`| ${fixture!.checks[0]?.name} | 4 of 4 |`)
    expect(report).toContain('**Flagged:**')
    expect(report).toMatch(/\*\*Recommended:\*\* \d+ runs per condition/u)
    expect(report).toContain('pilot the candidate condition too.')
    // 4 × $0.50 + 6 × $0.02.
    expect(report).toContain('$2.12 (4 runs, 6 judgements)')
    expect(report).toContain('Forecast')
  })

  it('gives no size when nothing was measured, and says which condition to pilot for one', async () => {
    const { report, ok } = await command('tied', TIED)
    expect(ok).toBe(true)
    expect(report).toContain('**No size recommended:** nothing was measured')
    expect(report).toContain('Pilot the candidate condition for a size.')
    expect(report).not.toContain('**Recommended:**')
    expect(report).not.toContain('Forecast')
  })

  it('takes the larger size of the conditions piloted, saying which set it', async () => {
    await command('both', TIED)
    const { report } = await command('both', judging('A'), { condition: 'current' })
    const [, size] = /\*\*Recommended:\*\* (\d+) runs/u.exec(report) ?? []
    expect(report).toContain(`**Sample size:** ${size} runs per condition, set by current`)
    expect(report).toContain('none: nothing measured')
    expect(report).not.toContain('pilot none')
  })

  it('names a pilot that has no size, and the baseline when only the candidate is piloted', async () => {
    const candidate = { condition: 'current' }
    await command('failed-first', LIMITED)
    const both = await command('failed-first', judging('A'), candidate)
    expect(both.report).toContain('none: no size')
    const alone = await command('candidate-alone', TIED, candidate)
    expect(alone.report).toContain('Pilot none for a size.')
  })

  it('flags no checks of which some pass', async () => {
    const [first] = fixture!.checks
    const failing = first !== undefined && 'run' in first ? first.run : ''
    const { report } = await command('mixed', TIED, {}, failing)
    expect(report).toContain(`| ${first?.name} | 0 of 4 |`)
    expect(report).toContain('| 4 of 4 |')
    expect(report).not.toContain('Flagged')
  })

  it('fails when the grader is stopped, saying why and recommending nothing', async () => {
    const { report, ok } = await command('stopped', LIMITED)
    expect(ok).toBe(false)
    expect(report).toContain(USAGE_LIMIT)
    expect(report).toContain('**No size recommended:** fewer than 3')
    expect(report).toContain('Left out')
    expect(report).toContain('an unknown cost')
  })

  it('takes the recorded runs its flags describe', async () => {
    const flags = { harness: 'claude', tier: 'standard', effort: 'medium' }
    expect(await command('described', TIED, flags)).toMatchObject({ ok: true })
  })

  it.each([
    ['harness', 'unknown'],
    ['tier', 'huge'],
    ['effort', 'none'],
    ['count', '2'],
    ['margin', '0'],
    ['grader', 'unknown'],
  ])('refuses a --%s of %s', async (flag, value) => {
    await expect(command(`refuses-${flag}`, TIED, { [flag]: value })).rejects.toThrow(UsageError)
  })
})
