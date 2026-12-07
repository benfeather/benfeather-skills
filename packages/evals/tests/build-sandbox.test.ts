import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { buildSandbox } from '../src/build-sandbox.ts'
import { EvalsError } from '../src/evals-error.ts'
import type { Harness } from '../src/harness.ts'
import { claude } from '../src/harnesses/claude.ts'
import { codex } from '../src/harnesses/codex.ts'
import { loadCondition } from '../src/load-condition.ts'
import { CONDITIONS } from './paths.ts'

/**
 * Where each harness looks for user-level skills, per its docs and source, given the
 * environment it runs with. Written independently of the layouts under test.
 */
const SKILL_ROOTS: Record<string, (env: Record<string, string>) => string[]> = {
  claude: (env) => [join(env['CLAUDE_CONFIG_DIR'] ?? join(env['HOME'] ?? '', '.claude'), 'skills')],
  codex: (env) => [
    join(env['CODEX_HOME'] ?? join(env['HOME'] ?? '', '.codex'), 'skills'),
    join(env['HOME'] ?? '', '.agents', 'skills'),
  ],
}

/** Where each harness reads user-level instructions. */
const INSTRUCTIONS: Record<string, (env: Record<string, string>) => string> = {
  claude: (env) => join(env['CLAUDE_CONFIG_DIR'] ?? '', 'CLAUDE.md'),
  codex: (env) => join(env['CODEX_HOME'] ?? '', 'AGENTS.md'),
}

let root = ''
let globalHome = ''
let parentEnv: Record<string, string> = {}

/**
 * Lists the skill folders under each root that exists.
 *
 * @param roots - Skill roots.
 * @returns The skill names found.
 */
async function skillsIn(roots: readonly string[]): Promise<string[]> {
  const found = await Promise.all(roots.map(async (dir) => readdir(dir).catch(() => [])))
  return found.flat().toSorted()
}

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'evals-sandbox-'))
  globalHome = join(root, 'global-home')
  for (const dir of ['.claude/skills/global-skill', '.agents/skills/global-skill', '.codex/skills/global-skill']) {
    await mkdir(join(globalHome, dir), { recursive: true })
    await writeFile(join(globalHome, dir, 'SKILL.md'), '---\nname: global-skill\n---\n')
  }
  await writeFile(join(globalHome, '.claude', 'CLAUDE.md'), 'Global instructions.\n')
  parentEnv = {
    PATH: '/usr/bin:/bin',
    HOME: globalHome,
    CLAUDE_CONFIG_DIR: join(globalHome, '.claude'),
    CODEX_HOME: join(globalHome, '.codex'),
    CLAUDECODE: '1',
    CLAUDE_CODE_SESSION_ID: 'parent-session',
    CLAUDE_CODE_OAUTH_TOKEN: 'claude-token',
    CODEX_API_KEY: 'codex-key',
  }
})

afterAll(async () => {
  await rm(root, { recursive: true, force: true })
})

describe.each<Harness>([claude, codex])('buildSandbox for $name', (harness) => {
  it('shows the harness only the condition, never a globally installed skill', async () => {
    const condition = await loadCondition(join(CONDITIONS, 'greeting-style'))
    const sandbox = await buildSandbox({
      condition,
      harness,
      dir: join(root, harness.name),
      parentEnv,
    })
    const roots = SKILL_ROOTS[harness.name]!(sandbox.env)
    expect(await skillsIn(roots)).toEqual(condition.skills)
    expect(await readFile(INSTRUCTIONS[harness.name]!(sandbox.env), 'utf8')).toBe(condition.instructions)
    for (const value of Object.values(sandbox.env)) expect(value).not.toContain(globalHome)
  })

  it('drops the parent session’s variables but carries the credential', async () => {
    const condition = await loadCondition(join(CONDITIONS, 'greeting-style'))
    const { env } = await buildSandbox({ condition, harness, dir: join(root, `${harness.name}-env`), parentEnv })
    expect(env['CLAUDECODE']).toBeUndefined()
    expect(env['CLAUDE_CODE_SESSION_ID']).toBeUndefined()
    expect(env['PATH']).toBe(parentEnv['PATH'])
    expect(harness.credentialVars.some((name) => env[name] === parentEnv[name])).toBe(true)
  })

  it('refuses to run without a credential for the harness', async () => {
    const condition = await loadCondition(join(CONDITIONS, 'greeting-style'))
    const bare = { PATH: '/usr/bin', HOME: globalHome }
    await expect(
      buildSandbox({ condition, harness, dir: join(root, `${harness.name}-bare`), parentEnv: bare }),
    ).rejects.toThrow(EvalsError)
  })
})

describe('loadCondition', () => {
  it('rejects a folder that does not exist', async () => {
    await expect(loadCondition(join(root, 'nowhere'))).rejects.toThrow(EvalsError)
  })
})
