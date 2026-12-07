import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { buildSandbox, type Sandbox } from '../src/build-sandbox.ts'
import { spawnExec } from '../src/exec.ts'
import type { Harness } from '../src/harness.ts'
import { claude } from '../src/harnesses/claude.ts'
import { codex } from '../src/harnesses/codex.ts'
import { loadGreet, STUB_GH, STUB_GH_OUTPUT } from './harness-fixtures.ts'

/** A worktree path a careless quote would split or end early. */
const WORKTREE = "/runs/it's a worktree"

/** Prints where `gh` resolves, what it prints, and the worktree variable, a line each. */
const PROBE = 'printf "%s\\n" "$(command -v gh)" "$(gh)" "$EVALS_WORKTREE"'

/** How an agent may run a shell command, each through a shell this machine has. */
const SHELLS = [
  ['zsh -lc, as Codex runs commands', ['zsh', '-lc', PROBE]],
  ['zsh -c, as Claude runs commands from its snapshot', ['zsh', '-c', PROBE]],
  ['bash -lc', ['bash', '-lc', PROBE]],
  ['sh -c, on the harness process’s own PATH', ['sh', '-c', PROBE]],
] as const satisfies readonly (readonly [string, readonly [string, ...string[]]])[]

const INSTALLED = SHELLS.filter(([, [program]]) => Bun.which(program) !== null)

/**
 * Runs the probe and reads its lines.
 *
 * @param command - The shell command line.
 * @param sandbox - The sandbox whose environment it runs in.
 * @returns Where `gh` resolved, what it printed, and the worktree variable.
 */
async function probe(command: readonly string[], sandbox: Sandbox) {
  const { stdout } = await spawnExec(command, { cwd: sandbox.home, env: sandbox.env })
  const [ghPath = '', ghOutput, worktree] = stdout.split('\n')
  return { ghPath, ghOutput, worktree }
}

/**
 * Builds a sandbox whose agent shell gets the stub `gh` and the worktree variable.
 *
 * @param harness - The harness.
 * @param dir - The folder to build it in.
 * @returns The sandbox.
 */
async function stubbedSandbox(harness: Harness, dir: string): Promise<Sandbox> {
  const { condition } = await loadGreet()
  return buildSandbox({
    condition,
    harness,
    dir,
    parentEnv: { PATH: Bun.env['PATH'], CLAUDE_CODE_OAUTH_TOKEN: 'token', CODEX_API_KEY: 'key' },
    shell: { bin: join(STUB_GH, 'bin'), vars: { EVALS_WORKTREE: WORKTREE } },
  })
}

let root = ''

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'evals-shell-'))
})

afterAll(async () => {
  await rm(root, { recursive: true, force: true })
})

describe.each<Harness>([claude, codex])('the agent’s shell under $name', (harness) => {
  let sandbox: Sandbox | undefined

  beforeAll(async () => {
    sandbox = await stubbedSandbox(harness, join(root, harness.name))
  })

  it.each(INSTALLED)('finds the stub gh first, through %s', async (_, command) => {
    const { ghPath, ghOutput, worktree } = await probe(command, sandbox!)
    expect(ghPath.startsWith(sandbox!.home)).toBe(true)
    expect(ghOutput).toBe(STUB_GH_OUTPUT)
    expect(worktree).toBe(WORKTREE)
  })

  it('names no path in the fixture, so the agent can’t find its way back to it', () => {
    for (const value of Object.values(sandbox!.env)) expect(value).not.toContain(STUB_GH)
  })
})

describe('the agent’s shell under claude, from CLAUDE_ENV_FILE alone', () => {
  it('finds the stub gh first after sourcing the file, whatever PATH it started with', async () => {
    const sandbox = await stubbedSandbox(claude, join(root, 'claude-env-file'))
    const command = ['sh', '-c', `PATH=/usr/bin:/bin && . "$CLAUDE_ENV_FILE" && ${PROBE}`]
    const { ghPath, ghOutput, worktree } = await probe(command, sandbox)
    expect(ghPath.startsWith(sandbox.home)).toBe(true)
    expect(ghOutput).toBe(STUB_GH_OUTPUT)
    expect(worktree).toBe(WORKTREE)
  })
})
