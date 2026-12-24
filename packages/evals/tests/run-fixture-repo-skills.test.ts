import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { spawnExec } from '../src/exec.ts'
import { runFixture } from '../src/run-fixture.ts'
import type { Run } from '../src/run-record.ts'
import { fakeHarness } from './fake-harness.ts'
import { makeRepo } from './git-repo.ts'
import { idleHost, loadGreet, noSeal } from './harness-fixtures.ts'

const context = {
  exec: spawnExec,
  now: () => new Date('2026-12-07T01:02:03.004Z'),
  parentEnv: { PATH: Bun.env['PATH'], FAKE_TOKEN: 'token' },
  seal: noSeal,
  host: idleHost,
}

describe('runFixture with a repo that ships its own skills', () => {
  /** Skills in each place a supported harness loads them from, at the root and below it. */
  const REPO_SKILLS = {
    '.claude/skills/repo-claude/SKILL.md': 'Repo skill.\n',
    '.claude/commands/repo-command.md': 'Repo command.\n',
    '.agents/skills/repo-agents/SKILL.md': 'Repo skill.\n',
    '.codex/skills/repo-codex/SKILL.md': 'Repo skill.\n',
    'app/.claude/skills/repo-nested/SKILL.md': 'Repo skill.\n',
  }

  /** Files beside them that no harness loads as skills. */
  const REPO_FILES = {
    'greet.sh': '#!/bin/sh\necho "Hello, world!"\n',
    '.claude/notes.md': 'Notes.\n',
    'docs/skills/guide.md': 'Guide.\n',
  }

  let scratch = ''
  let run: Run | undefined
  let saw = ''
  let pinned = ''

  beforeAll(async () => {
    scratch = await mkdtemp(join(tmpdir(), 'evals-repo-skills-'))
    const repo = join(scratch, 'repo')
    pinned = await makeRepo(repo, { ...REPO_FILES, ...REPO_SKILLS })
    const greet = await loadGreet()
    const fixture = { ...greet.fixture, repo, commit: pinned }
    const request = { ...greet, fixture, harness: fakeHarness, runsDir: scratch }
    ;({ run } = await runFixture({ ...request, tier: 'standard', effort: 'medium' }, context))
    const { toolCalls } = fakeHarness.parseTranscript(run.transcript, '')
    const probe = toolCalls.find((call) => call.tool === 'probe')?.text ?? ''
    saw = Buffer.from(probe, 'base64').toString('utf8')
  })

  afterAll(async () => {
    await rm(scratch, { recursive: true, force: true })
  })

  it('removes every repo skill folder before the agent starts, and records each', () => {
    for (const path of Object.keys(REPO_SKILLS)) expect(saw).not.toContain(path)
    expect(run?.record.strippedSkillDirs).toEqual(
      expect.arrayContaining(['.claude/skills', '.agents/skills', 'app/.claude/skills']),
    )
    expect(run?.record.strippedSkillDirs).toHaveLength(5)
  })

  it('keeps the repo’s other files, its other agent files among them', () => {
    for (const path of Object.keys(REPO_FILES)) expect(saw).toContain(`./${path}`)
  })

  it('shows the agent a clean clone at the pinned commit, and records no deletion', () => {
    expect(saw).not.toMatch(/^ ?D /mu)
    expect(run?.record.commit).toBe(pinned)
    expect(run?.diff).not.toContain('deleted file')
  })
})
