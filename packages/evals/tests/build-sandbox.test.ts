import { lstat, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { buildSandbox } from '../src/build-sandbox.ts'
import type { Harness } from '../src/harness.ts'
import { claude } from '../src/harnesses/claude.ts'
import { codex } from '../src/harnesses/codex.ts'
import { loadCondition } from '../src/load-condition.ts'
import { CONDITIONS, loadGreet } from './harness-fixtures.ts'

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

/** No stub tools and no variables for the agent's shell. */
const NO_SHELL = { bin: undefined, vars: {} }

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
  const globalSkills = ['.claude/skills', '.agents/skills', '.codex/skills'].map((dir) =>
    join(globalHome, dir, 'global-skill'),
  )
  await Promise.all(
    globalSkills.map(async (dir) => {
      await mkdir(dir, { recursive: true })
      await writeFile(join(dir, 'SKILL.md'), '---\nname: global-skill\n---\n')
    }),
  )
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
    const { condition } = await loadGreet()
    const sandbox = await buildSandbox({
      shell: NO_SHELL,
      condition,
      harness,
      dir: join(root, harness.name),
      parentEnv,
    })
    const roots = SKILL_ROOTS[harness.name]!(sandbox.env)
    expect(await skillsIn(roots)).toEqual(condition.skills)
    expect(await readFile(INSTRUCTIONS[harness.name]!(sandbox.env), 'utf8')).toBe(
      condition.instructions,
    )
    for (const value of Object.values(sandbox.env)) expect(value).not.toContain(globalHome)
  })

  it('drops the parent session’s variables but carries the credential', async () => {
    const { condition } = await loadGreet()
    const { env } = await buildSandbox({
      shell: NO_SHELL,
      condition,
      harness,
      dir: join(root, `${harness.name}-env`),
      parentEnv,
    })
    expect(env['CLAUDECODE']).toBeUndefined()
    expect(env['CLAUDE_CODE_SESSION_ID']).toBeUndefined()
    expect(env['PATH']).toBe(parentEnv['PATH'])
    expect(harness.credentialVars.some((name) => env[name] === parentEnv[name])).toBe(true)
  })

  it.each([
    [
      'a HOME with no login',
      (): Record<string, string> => ({ PATH: '/usr/bin', HOME: globalHome }),
    ],
    ['no HOME', (): Record<string, string> => ({ PATH: '/usr/bin' })],
  ])('refuses to run without a credential, given %s', async (_, bareEnv) => {
    const { condition } = await loadGreet()
    const bare = bareEnv()
    await expect(
      buildSandbox({
        shell: NO_SHELL,
        condition,
        harness,
        dir: join(root, `${harness.name}-bare`),
        parentEnv: bare,
      }),
    ).rejects.toMatchObject({ reason: 'no-credential' })
  })
})

describe('buildSandbox for codex on a ChatGPT login', () => {
  /**
   * Makes a parent HOME whose Codex config dir holds a login and a global skill.
   *
   * @param name - The folder to make it in, under the test root.
   * @returns The parent's `auth.json` and an environment with no credential variable.
   */
  async function loggedInParent(
    name: string,
  ): Promise<{ authFile: string; env: Record<string, string> }> {
    const home = join(root, name)
    const authFile = join(home, '.codex', 'auth.json')
    await mkdir(join(home, '.codex', 'skills', 'global-skill'), { recursive: true })
    await writeFile(authFile, '{"auth_mode":"chatgpt"}\n')
    return { authFile, env: { PATH: '/usr/bin', HOME: home } }
  }

  it('links the parent’s auth.json, and nothing else of its config', async () => {
    const { condition } = await loadGreet()
    const parent = await loggedInParent('chatgpt-parent')
    const { env } = await buildSandbox({
      shell: NO_SHELL,
      condition,
      harness: codex,
      dir: join(root, 'chatgpt'),
      parentEnv: parent.env,
    })
    expect((await readdir(env['CODEX_HOME'] ?? '')).toSorted()).toEqual([
      'AGENTS.md',
      'auth.json',
      'config.toml',
    ])
  })

  it('writes a refreshed login through to the parent’s auth.json', async () => {
    const { condition } = await loadGreet()
    const parent = await loggedInParent('refresh-parent')
    const { env } = await buildSandbox({
      shell: NO_SHELL,
      condition,
      harness: codex,
      dir: join(root, 'refresh'),
      parentEnv: parent.env,
    })
    await writeFile(join(env['CODEX_HOME'] ?? '', 'auth.json'), 'refreshed\n')
    expect(await readFile(parent.authFile, 'utf8')).toBe('refreshed\n')
  })

  it('finds the login where the parent’s CODEX_HOME points', async () => {
    const { condition } = await loadGreet()
    const parent = await loggedInParent('relocated-parent')
    const { env } = await buildSandbox({
      shell: NO_SHELL,
      condition,
      harness: codex,
      dir: join(root, 'relocated'),
      parentEnv: { PATH: '/usr/bin', HOME: globalHome, CODEX_HOME: dirname(parent.authFile) },
    })
    expect(await readdir(env['CODEX_HOME'] ?? '')).toContain('auth.json')
  })

  it('counts an empty credential variable as unset and uses the login', async () => {
    const { condition } = await loadGreet()
    const parent = await loggedInParent('empty-key-parent')
    const { env } = await buildSandbox({
      shell: NO_SHELL,
      condition,
      harness: codex,
      dir: join(root, 'empty-key'),
      parentEnv: { ...parent.env, CODEX_API_KEY: '' },
    })
    expect(await readdir(env['CODEX_HOME'] ?? '')).toContain('auth.json')
    expect(env['CODEX_API_KEY']).toBeUndefined()
  })

  it('prefers a credential variable over the login', async () => {
    const { condition } = await loadGreet()
    const parent = await loggedInParent('key-parent')
    const { env } = await buildSandbox({
      shell: NO_SHELL,
      condition,
      harness: codex,
      dir: join(root, 'key'),
      parentEnv: { ...parent.env, CODEX_API_KEY: 'codex-key' },
    })
    expect(await readdir(env['CODEX_HOME'] ?? '')).not.toContain('auth.json')
    expect(env['CODEX_API_KEY']).toBe('codex-key')
  })
})

describe('buildSandbox with a symlinked skill', () => {
  it('copies the skill’s files, so every path the agent opens lies inside the sandbox', async () => {
    const conditionDir = join(root, 'linked-condition')
    await mkdir(join(conditionDir, 'skills'), { recursive: true })
    await symlink(
      join(globalHome, '.agents', 'skills', 'global-skill'),
      join(conditionDir, 'skills', 'linked'),
    )
    const condition = await loadCondition(conditionDir)
    const sandbox = await buildSandbox({
      shell: NO_SHELL,
      condition,
      harness: codex,
      dir: join(root, 'linked'),
      parentEnv,
    })
    const skill = join(sandbox.skillsRoot, 'linked')
    expect((await lstat(skill)).isSymbolicLink()).toBe(false)
    expect(await readdir(skill)).toEqual(['SKILL.md'])
  })
})

describe('buildSandbox with settled files', () => {
  it('gives the sandbox the settled files in place of the fixed ones', async () => {
    const { condition } = await loadGreet()
    const sandbox = await buildSandbox({
      shell: NO_SHELL,
      condition,
      harness: codex,
      dir: join(root, 'settled'),
      parentEnv,
      files: { '.codex/config.toml': 'settled = true\n' },
    })
    expect(await readFile(join(sandbox.home, '.codex', 'config.toml'), 'utf8')).toBe(
      'settled = true\n',
    )
  })
})

describe('loadCondition', () => {
  it('reads an empty folder as the condition with no skills and no instructions', async () => {
    const empty = join(root, 'no-skills')
    await mkdir(empty)
    expect(await loadCondition(empty)).toMatchObject({
      name: 'no-skills',
      skills: [],
      instructions: '',
    })
  })

  it('rejects a folder that does not exist', async () => {
    await expect(loadCondition(join(CONDITIONS, 'nowhere'))).rejects.toMatchObject({
      reason: 'bad-condition',
    })
  })
})
