import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { spawnExec } from '../src/exec.ts'
import { AGENT_TIMEOUT_MS, type AgentOutcome, runAgent } from '../src/run-agent.ts'
import type { Seal } from '../src/seal.ts'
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
      sealing: undefined,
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

  it('leaves a harness on the parent’s login unsealed, since it rewrites that file', async () => {
    work = await mkdtemp(join(tmpdir(), 'evals-agent-'))
    await mkdir(join(work, 'parent'))
    await writeFile(join(work, 'parent', 'login.json'), '{}')
    const { condition } = await loadGreet()
    const seal: Seal = () => Promise.reject(new Error('sealed a run on the login file'))
    const { sealRefusal } = await runAgent(
      {
        harness: { ...fakeHarness, loginFile: 'login.json' },
        condition,
        request: { prompt: 'Fix greet.sh.', model: 'fake-fast', effort: 'low' },
        cwd: work,
        bin: undefined,
        homeDir: join(work, 'home'),
        timeoutMs: AGENT_TIMEOUT_MS,
        listSkillsFirst: false,
        sealing: { seal, tmpDir: join(work, 'tmp') },
      },
      {
        exec: spawnExec,
        now: () => new Date(),
        parentEnv: { PATH: Bun.env['PATH'], FAKE_HOME: join(work, 'parent') },
      },
    )
    expect(sealRefusal).toContain('set FAKE_TOKEN')
  })
})
