import { access, mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { spawnExec } from '../src/exec.ts'
import { loadFixture } from '../src/load-fixture.ts'
import { runFixture } from '../src/run-fixture.ts'
import { RUN_FILES } from '../src/run-record.ts'
import { fakeHarness, takingTurns } from './fake-harness.ts'
import { idleHost, loadGreet, noSeal, STUB_GH } from './harness-fixtures.ts'

let runsDir = ''
let runDir = ''
let request: Parameters<typeof runFixture>[0] | undefined

const context = {
  exec: spawnExec,
  now: () => new Date('2026-12-07T01:02:03.004Z'),
  parentEnv: { PATH: Bun.env['PATH'], FAKE_TOKEN: 'token' },
  seal: noSeal,
  host: idleHost,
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
      words: request?.condition.words,
      instructions: request?.condition.instructions,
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

  it('records the machine, and how loaded it was before and after the agent ran', async () => {
    const loads = [idleHost(), { ...idleHost(), load: [8, 4, 2] }]
    const dir = await mkdtemp(join(tmpdir(), 'evals-runs-'))
    try {
      const host = (): ReturnType<typeof idleHost> => loads.shift() ?? idleHost()
      const { run } = await runFixture({ ...request!, runsDir: dir }, { ...context, host })
      expect(run.record.machine).toEqual({
        name: idleHost().name,
        cores: idleHost().cores,
        load: { start: [0, 0, 0], end: [8, 4, 2] },
      })
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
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

  it('tells the agent its condition’s name nowhere: not in its paths, files or environment', async () => {
    const { name, skillsDir } = request!.condition
    expect(skillsDir).toContain(name)
    const seesAll = 'env; pwd; find ..; grep -rI "" ..'
    const harness: typeof fakeHarness = {
      ...fakeHarness,
      command: () => ['sh', '-c', seesAll],
      parseTranscript: (_, skillsRoot) => fakeHarness.parseTranscript('', skillsRoot),
    }
    const dir = await mkdtemp(join(tmpdir(), 'evals-runs-'))
    try {
      const { run } = await runFixture({ ...request!, harness, runsDir: dir }, context)
      expect(run.transcript).toContain('/home/.agents/skills/shell-style/SKILL.md')
      expect(run.transcript).not.toContain(name)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('fails with a command error when the pinned commit is not in the repo', async () => {
    const fixture = { ...request!.fixture, commit: '0'.repeat(40) }
    await expect(runFixture({ ...request!, fixture }, context)).rejects.toMatchObject({
      reason: 'command-failed',
    })
  })
})

describe('runFixture with a fixture that ships stub tools', () => {
  let probe = ''
  let agentHome = ''

  beforeAll(async () => {
    const fixture = await loadFixture(STUB_GH, spawnExec)
    const { run } = await runFixture({ ...request!, fixture }, context)
    const { toolCalls } = fakeHarness.parseTranscript(run.transcript, '')
    const text = (tool: string): string => toolCalls.find((call) => call.tool === tool)?.text ?? ''
    probe = Buffer.from(text('probe'), 'base64').toString('utf8')
    agentHome = text('env')
  })

  it('puts the fixture’s stub gh first on the agent’s PATH, from a copy in its sandbox', () => {
    const ghPath = probe.trimEnd().split('\n').at(-1) ?? ''
    expect(ghPath.startsWith(agentHome)).toBe(true)
    expect(ghPath.endsWith('/gh')).toBe(true)
  })

  it('tells the agent its worktree', () => {
    expect(probe).toMatch(/^EVALS_WORKTREE=\//mu)
  })

  it('leaves the agent no remote, reflog, setting or variable that names the fixture', () => {
    expect(probe).not.toMatch(/^origin\s/mu)
    expect(probe).not.toContain(STUB_GH)
  })
})

describe('runFixture with skills other than the condition’s', () => {
  /**
   * The fake harness, reporting the skills it saw at start.
   *
   * @param visibleSkills - What it reports.
   * @returns The harness.
   */
  function seeing(visibleSkills: readonly string[]): typeof fakeHarness {
    return {
      ...fakeHarness,
      parseTranscript: (text, skillsRoot) => ({
        ...fakeHarness.parseTranscript(text, skillsRoot),
        visibleSkills,
      }),
    }
  }

  it('refuses to record a no-skills run that saw a skill', async () => {
    const condition = { ...request!.condition, name: 'none', skills: [] }
    const dir = await mkdtemp(join(tmpdir(), 'evals-runs-'))
    try {
      const refused = runFixture(
        { ...request!, condition, harness: seeing(['design']), runsDir: dir },
        context,
      )
      await expect(refused).rejects.toMatchObject({
        reason: 'stray-skills',
        message: expect.stringContaining('none run saw skills its condition doesn’t hold: design'),
      })
      expect(await readdir(dir)).toEqual([])
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('refuses a run that saw a skill beside its condition’s', async () => {
    const harness = seeing(['shell-style', 'doctor'])
    await expect(runFixture({ ...request!, harness }, context)).rejects.toMatchObject({
      reason: 'stray-skills',
      message: expect.stringMatching(/: doctor$/u),
    })
  })

  it('refuses to record a run that missed one of its condition’s skills', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'evals-runs-'))
    try {
      const refused = runFixture({ ...request!, harness: seeing([]), runsDir: dir }, context)
      await expect(refused).rejects.toMatchObject({
        reason: 'missing-skills',
        message: expect.stringMatching(/: shell-style$/u),
      })
      expect(await readdir(dir)).toEqual([])
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('records a run that saw only its condition’s skills', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'evals-runs-'))
    try {
      const { run } = await runFixture(
        { ...request!, harness: seeing(['shell-style']), runsDir: dir },
        context,
      )
      expect(run.record.visibleSkills).toEqual(['shell-style'])
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})

describe('runFixture with a harness that lists its skills before the agent starts', () => {
  /**
   * The fake harness, listing its skills with a shell command, one per line, and leaving a
   * marker file when its agent starts.
   *
   * @param script - The listing's script.
   * @param marker - The file the agent creates.
   * @returns The harness.
   */
  function listing(script: string, marker: string): typeof fakeHarness {
    return {
      ...fakeHarness,
      skillsListing: {
        command: ['sh', '-c', script],
        parse: ({ stdout }) => stdout.split('\n').filter((line) => line !== ''),
      },
      command: (agentRequest) => [
        'sh',
        '-c',
        'touch "$0" && exec "$@"',
        marker,
        ...fakeHarness.command(agentRequest),
      ],
    }
  }

  let scratch = ''
  let marker = ''

  beforeAll(async () => {
    scratch = await mkdtemp(join(tmpdir(), 'evals-listing-'))
    marker = join(scratch, 'agent-started')
  })

  afterAll(async () => {
    await rm(scratch, { recursive: true, force: true })
  })

  it('records the skills the listing finds in the sandbox as the ones the run saw', async () => {
    const harness = listing('ls "$HOME/.agents/skills"', marker)
    const { run } = await runFixture({ ...request!, harness, runsDir: scratch }, context)
    expect(run.record.visibleSkills).toEqual(['shell-style'])
  })

  it('lists the skills without the run’s credential, so the listing can’t call a model', async () => {
    const script = '[ -z "${FAKE_TOKEN-}" ] && ls "$HOME/.agents/skills"'
    const { run } = await runFixture(
      { ...request!, harness: listing(script, marker), runsDir: join(scratch, 'uncredentialed') },
      context,
    )
    expect(run.record.visibleSkills).toEqual(['shell-style'])
  })

  it('refuses a run that would see a stray skill before its agent starts', async () => {
    await rm(marker, { force: true })
    const harness = listing('ls "$HOME/.agents/skills"; echo design', marker)
    await expect(runFixture({ ...request!, harness }, context)).rejects.toMatchObject({
      reason: 'stray-skills',
      message: expect.stringMatching(/: design$/u),
    })
    await expect(access(marker)).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('refuses a run that would miss one of its condition’s skills before its agent starts', async () => {
    await rm(marker, { force: true })
    await expect(
      runFixture({ ...request!, harness: listing('true', marker) }, context),
    ).rejects.toMatchObject({ reason: 'missing-skills' })
    await expect(access(marker)).rejects.toMatchObject({ code: 'ENOENT' })
  })
})

describe('runFixture on a trigger run', () => {
  let scratch = ''

  beforeAll(async () => {
    scratch = await mkdtemp(join(tmpdir(), 'evals-trigger-'))
  })

  afterAll(async () => {
    await rm(scratch, { recursive: true, force: true })
  })

  it('stops the agent at the limit, and records that it did and what it had opened', async () => {
    const harness = takingTurns(5)
    const { dir, run, ending } = await runFixture(
      { ...request!, harness, maxTurns: 2, runsDir: join(scratch, 'stopped') },
      context,
    )
    expect(run.record.turns).toBe(2)
    expect(JSON.parse(await readFile(join(dir, RUN_FILES.record), 'utf8'))).toMatchObject({
      trigger: { maxTurns: 2, stopped: true },
    })
    expect(JSON.parse(await readFile(join(dir, RUN_FILES.activation), 'utf8'))).toEqual([])
    expect(ending.ok).toBe(true)
  })

  it('records an agent that finished within the limit as a trigger run it did not stop', async () => {
    const { run, ending } = await runFixture(
      { ...request!, harness: takingTurns(2), maxTurns: 5, runsDir: join(scratch, 'finished') },
      context,
    )
    expect(run.record.trigger).toEqual({ maxTurns: 5, stopped: false })
    expect(ending.ok).toBe(true)
  })

  it('marks no full run as a trigger run', async () => {
    const { run } = await runFixture(
      { ...request!, harness: takingTurns(3), runsDir: join(scratch, 'full') },
      context,
    )
    expect(run.record.turns).toBe(3)
    expect(run.record).not.toHaveProperty('trigger')
  })

  it('tells an agent that failed from one its limit stopped', async () => {
    const harness = { ...takingTurns(1), command: () => ['sh', '-c', 'exit 1'] as const }
    const { ending } = await runFixture(
      { ...request!, harness, maxTurns: 2, runsDir: join(scratch, 'failed') },
      context,
    )
    expect(ending.ok).toBe(false)
  })

  it('refuses a harness that can’t be told to stop, before its agent starts', async () => {
    const runs = join(scratch, 'refused')
    await expect(
      runFixture({ ...request!, maxTurns: 2, runsDir: runs }, context),
    ).rejects.toMatchObject({ reason: 'no-turn-limit' })
    await expect(access(runs)).rejects.toMatchObject({ code: 'ENOENT' })
  })
})
