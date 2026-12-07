import { access, mkdtemp, readFile, rm } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { spawnExec } from '../src/exec.ts'
import { runFixture, type RunRequest } from '../src/run-fixture.ts'
import { RUN_FILES } from '../src/run-record.ts'
import { fakeHarness } from './fake-harness.ts'
import { loadGreet } from './harness-fixtures.ts'

let runsDir = ''
let runDir = ''
let request: RunRequest | undefined

const context = {
  exec: spawnExec,
  now: () => new Date('2026-12-07T01:02:03.004Z'),
  parentEnv: { PATH: Bun.env['PATH'], FAKE_TOKEN: 'token' },
}

/**
 * Reads a file of the run folder.
 *
 * @param name - The file.
 * @returns Its text.
 */
async function runFile(name: string): Promise<string> {
  return readFile(join(runDir, name), 'utf8')
}

beforeAll(async () => {
  runsDir = await mkdtemp(join(tmpdir(), 'evals-runs-'))
  const { fixture, condition } = await loadGreet()
  request = {
    fixture,
    condition: { ...condition, revisions: { 'greeting-source': 'f'.repeat(40) } },
    harness: fakeHarness,
    tier: 'standard',
    effort: 'medium',
    runsDir,
  }
  ;({ dir: runDir } = await runFixture(request, context))
})

afterAll(async () => {
  await rm(runsDir, { recursive: true, force: true })
})

describe('runFixture', () => {
  it('records the agent’s change as a diff against the pinned commit', async () => {
    expect(await runFile(RUN_FILES.diff)).toMatch(/^\+echo "Hello, \$\{1:-world\}!"$/mu)
  })

  it('records the run: fixture, condition, harness, model for the tier, and outcome', async () => {
    const record: unknown = JSON.parse(await runFile(RUN_FILES.record))
    expect(record).toMatchObject({
      fixture: 'synthetic-greet',
      commit: request?.fixture.commit,
      condition: 'greeting-style',
      skills: ['shell-style'],
      revisions: { 'greeting-source': 'f'.repeat(40) },
      harness: 'fake',
      tier: 'standard',
      model: 'fake-standard',
      effort: 'medium',
      startedAt: '2026-12-07T01:02:03.004Z',
      exitCode: 0,
      completed: true,
    })
  })

  it('keeps the transcript and stderr verbatim', async () => {
    expect(await runFile(RUN_FILES.transcript)).toContain('"tool":"sh"')
    expect(await runFile(RUN_FILES.stderr)).toContain('model=fake-standard effort=medium')
  })

  it('logs the skill files the agent opened', async () => {
    expect(JSON.parse(await runFile(RUN_FILES.activation))).toEqual([
      { skill: 'shell-style', file: 'SKILL.md', tool: 'sh' },
    ])
  })

  it('runs the agent in a sandbox HOME, removed afterwards', async () => {
    const { toolCalls } = fakeHarness.parseTranscript(await runFile(RUN_FILES.transcript), '')
    const agentHome = toolCalls.find(({ tool }) => tool === 'env')?.text ?? ''
    expect(agentHome).not.toBe(homedir())
    await expect(access(agentHome)).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('fails with a command error when the pinned commit is not in the repo', async () => {
    const fixture = { ...request!.fixture, commit: '0'.repeat(40) }
    await expect(runFixture({ ...request!, fixture }, context)).rejects.toMatchObject({
      reason: 'command-failed',
    })
  })
})
