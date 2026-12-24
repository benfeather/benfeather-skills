import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { z } from 'zod'

import { buildSandbox, settleFiles } from '../src/build-sandbox.ts'
import { spawnExec } from '../src/exec.ts'
import { claude } from '../src/harnesses/claude.ts'
import { parseClaudeBuiltins } from '../src/harnesses/claude-transcript.ts'
import { type Condition, loadCondition } from '../src/load-condition.ts'
import { parseJsonLines } from '../src/transcript.ts'
import { CONDITIONS } from './harness-fixtures.ts'

/** How long a real `claude` start may take. */
const REAL_CLAUDE_TIMEOUT_MS = 60 * 1000

let root = ''

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'evals-claude-builtins-'))
})

afterAll(async () => {
  await rm(root, { recursive: true, force: true })
})

/**
 * Starts the installed `claude`'s skills listing in a sandbox built from the condition, with its
 * builtins settled. With no credential it stops at its init event, before a model call.
 *
 * @param condition - The condition.
 * @param name - A folder name for the sandbox.
 * @returns The transcript it printed.
 */
async function startedUnder(condition: Condition, name: string): Promise<string> {
  const parentEnv = {
    PATH: Bun.env['PATH'],
    TMPDIR: Bun.env['TMPDIR'],
    ANTHROPIC_API_KEY: 'unused',
  }
  const files = await settleFiles(claude, condition.skills, parentEnv, spawnExec)
  const sandbox = await buildSandbox({
    files,
    condition,
    harness: claude,
    dir: join(root, name, 'home'),
    parentEnv,
    shell: { bin: undefined, vars: {} },
  })
  const { ANTHROPIC_API_KEY: _unused, ...env } = sandbox.env
  const cwd = join(root, name, 'repo')
  await mkdir(cwd, { recursive: true })
  const command = claude.skillsListing?.command ?? []
  const { stdout } = await spawnExec(command, { cwd, env, timeoutMs: REAL_CLAUDE_TIMEOUT_MS })
  return stdout
}

/** The tools that start or message a sub-agent; Claude Code's init event calls `Agent` by its older name, `Task`. */
const SUB_AGENT_TOOLS = ['Agent', 'Task', 'ListAgents', 'SendMessage']

const INIT_TOOLS = z.object({ subtype: z.literal('init'), tools: z.array(z.string()) })

/**
 * Reads the tools a transcript's init event gives the agent.
 *
 * @param transcript - The transcript.
 * @returns Their names.
 */
function toolsIn(transcript: string): readonly string[] {
  const inits = parseJsonLines(transcript).map((event) => INIT_TOOLS.safeParse(event).data)
  return inits.find((init) => init !== undefined)?.tools ?? []
}

/** An init event listing three builtin skills, as an uncredentialed `claude -p` prints it. */
const BUILTINS_TRANSCRIPT = join(import.meta.dirname, 'transcripts', 'claude-builtins.jsonl')

describe('claude.skillsListing.parse', () => {
  it('reads the skills its init event lists, though the run exits non-zero without a login', async () => {
    const stdout = await readFile(BUILTINS_TRANSCRIPT, 'utf8')
    expect(claude.skillsListing?.parse({ exitCode: 1, stdout, stderr: '' })).toEqual([
      'design',
      'doctor',
      'plugin-authoring',
    ])
  })

  it('fails with a command error naming the CLI’s complaint when there is no init event', () => {
    const result = { exitCode: 2, stdout: '', stderr: 'unknown option --effort\n' }
    expect(() => claude.skillsListing?.parse(result)).toThrow(
      expect.objectContaining({
        reason: 'command-failed',
        message: expect.stringContaining('unknown option --effort'),
      }),
    )
  })
})

describe.skipIf(Bun.which('claude') === null)('the installed claude in a settled sandbox', () => {
  it(
    'loads no plugin, skill or sub-agent tool under the no-skills condition',
    async () => {
      const empty = join(root, 'none-condition')
      await mkdir(empty)
      const transcript = await startedUnder(await loadCondition(empty), 'none')
      expect(parseClaudeBuiltins(transcript)).toEqual({ skills: [], plugins: [] })
      const tools = toolsIn(transcript)
      expect(tools).toContain('Bash')
      expect(tools.filter((tool) => SUB_AGENT_TOOLS.includes(tool))).toEqual([])
    },
    REAL_CLAUDE_TIMEOUT_MS,
  )

  it(
    'loads only the condition’s skills under a condition with skills',
    async () => {
      const condition = await loadCondition(join(CONDITIONS, 'greeting-style'))
      expect(parseClaudeBuiltins(await startedUnder(condition, 'greeting-style'))).toEqual({
        skills: ['shell-style'],
        plugins: [],
      })
    },
    REAL_CLAUDE_TIMEOUT_MS,
  )
})
