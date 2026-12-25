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
  const run = { condition: 'none', harness: 'claude', diff: GREET_FIX, costUsd: 0.5 }
  await writeFakeRuns(runs, fixture!, [run, run, run, run])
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
    const { report, ok } = await command('reports', TIED)
    expect(ok).toBe(true)
    expect(report).toContain('0 made now')
    expect(report).toContain(`| ${fixture!.checks[0]?.name} | 4 of 4 |`)
    expect(report).toContain('**Flagged:**')
    expect(report).toContain('**Recommended:** 3 runs per condition')
    expect(report).toContain('**Nothing measured:**')
    // 4 × $0.50 + 6 × $0.02, then 6 × $0.50 + 9 × $0.02.
    expect(report).toContain('$2.12 (4 runs, 6 judgements)')
    expect(report).toContain('$3.18 (6 runs, 9 judgements)')
  })

  it('says the size rests on the other condition varying as much, once verdicts differ', async () => {
    const { report } = await command('varied', judging('A'))
    expect(report).toContain("vary as none's do")
    expect(report).not.toContain('Nothing measured')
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
    expect(report).toContain('**No size recommended:**')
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
