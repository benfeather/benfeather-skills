import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { buildSandbox } from '../src/build-sandbox.ts'
import { type ExecResult, spawnExec } from '../src/exec.ts'
import { codex } from '../src/harnesses/codex.ts'
import { codexSkillsListing } from '../src/harnesses/codex-skills.ts'
import { loadCondition } from '../src/load-condition.ts'
import { CONDITIONS } from './harness-fixtures.ts'

/** A `skills/list` reply for three skills (`scripts/record-codex-skills-list.sh`). */
const SKILLS_LIST = join(import.meta.dirname, 'transcripts', 'codex-skills-list.json')

/** How long a real `codex app-server` start may take. */
const REAL_CODEX_TIMEOUT_MS = 60 * 1000

/**
 * A listing's result that exited 0 with the given stdout.
 *
 * @param stdout - What it printed.
 * @returns The result.
 */
function replied(stdout: string): ExecResult {
  return { exitCode: 0, stdout, stderr: '' }
}

describe('codexSkillsListing.parse', () => {
  it('lists every enabled skill, user-only ones and names with a colon included', async () => {
    const stdout = await readFile(SKILLS_LIST, 'utf8')
    expect(codexSkillsListing.parse(replied(stdout))).toEqual([
      'shell-style',
      'src:with-paths',
      'user-only',
    ])
  })

  it('leaves out the skills Codex has disabled', async () => {
    const reply = JSON.parse(await readFile(SKILLS_LIST, 'utf8'), (key, value: unknown) =>
      key === 'enabled' ? false : value,
    ) as unknown
    expect(codexSkillsListing.parse(replied(JSON.stringify(reply)))).toEqual([])
  })

  it('fails with a command error on an error reply or none', () => {
    const error = JSON.stringify({ id: 2, error: { code: -32_600, message: 'unknown method' } })
    expect(() => codexSkillsListing.parse(replied(error))).toThrow(
      expect.objectContaining({
        reason: 'command-failed',
        message: expect.stringContaining('unknown method'),
      }),
    )
    expect(() => codexSkillsListing.parse(replied(''))).toThrow(
      expect.objectContaining({ reason: 'command-failed' }),
    )
  })

  it('fails with a command error naming the server’s complaint when the listing exits non-zero', () => {
    const result = { exitCode: 1, stdout: '', stderr: 'codex: config.toml is invalid\n' }
    expect(() => codexSkillsListing.parse(result)).toThrow(
      expect.objectContaining({
        reason: 'command-failed',
        message: expect.stringContaining('config.toml is invalid'),
      }),
    )
  })
})

describe.skipIf(Bun.which('codex') === null)('codexSkillsListing with the installed codex', () => {
  let root = ''

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'evals-codex-skills-'))
  })

  afterAll(async () => {
    await rm(root, { recursive: true, force: true })
  })

  it(
    'lists the condition’s skills in a sandbox built from it',
    async () => {
      const condition = await loadCondition(join(CONDITIONS, 'greeting-style'))
      const sandbox = await buildSandbox({
        condition,
        harness: codex,
        dir: join(root, 'home'),
        parentEnv: { PATH: Bun.env['PATH'], TMPDIR: Bun.env['TMPDIR'], CODEX_API_KEY: 'unused' },
        shell: { bin: undefined, vars: {} },
      })
      const cwd = join(root, 'repo')
      await mkdir(cwd)
      const result = await spawnExec(codexSkillsListing.command, {
        cwd,
        env: sandbox.env,
        timeoutMs: REAL_CODEX_TIMEOUT_MS,
      })
      expect(result).toMatchObject({ exitCode: 0 })
      expect(codexSkillsListing.parse(result)).toEqual(condition.skills)
    },
    REAL_CODEX_TIMEOUT_MS,
  )
})
