import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { spawnExec } from '../src/exec.ts'
import { AGENT_TIMEOUT_MS, type AgentOutcome, runAgent } from '../src/run-agent.ts'
import { fakeHarness } from './fake-harness.ts'
import { loadGreet } from './harness-fixtures.ts'

let work = ''

afterEach(async () => {
  await rm(work, { recursive: true, force: true })
})

/**
 * Runs the fake agent, which opens the condition's shell-style skill, on a prompt.
 *
 * @param prompt - The prompt.
 * @returns What the session showed.
 */
async function runPrompt(prompt: string): Promise<AgentOutcome> {
  work = await mkdtemp(join(tmpdir(), 'evals-agent-'))
  const cwd = join(work, 'repo')
  await mkdir(cwd)
  const { condition } = await loadGreet()
  return runAgent(
    {
      harness: fakeHarness,
      condition,
      request: { prompt, model: 'fake-fast', effort: 'low' },
      cwd,
      bin: undefined,
      homeDir: join(work, 'home'),
      timeoutMs: AGENT_TIMEOUT_MS,
      listSkillsFirst: true,
    },
    {
      exec: spawnExec,
      now: () => new Date('2026-12-07T01:02:03.004Z'),
      parentEnv: { PATH: Bun.env['PATH'], FAKE_TOKEN: 'token' },
    },
  )
}

describe('runAgent', () => {
  it('logs a skill the prompt invoked as opened by the prompt, before any tool opens it', async () => {
    const { activation } = await runPrompt('/shell-style Fix greet.sh.')
    expect(activation).toEqual([{ skill: 'shell-style', file: 'SKILL.md', tool: 'prompt' }])
  })

  it('logs nothing for a prompt invoking a skill the condition doesn’t hold', async () => {
    const { activation } = await runPrompt('/grilling Fix greet.sh.')
    expect(activation).toEqual([{ skill: 'shell-style', file: 'SKILL.md', tool: 'sh' }])
  })
})
