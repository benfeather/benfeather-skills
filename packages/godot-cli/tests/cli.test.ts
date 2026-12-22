import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { type Result, ToolError } from '@benfeather-skills/engine-runtime'
import { afterEach, expect, it, vi, onTestFinished } from 'vitest'

import { globals, main, printResult, reportFailure, runHook, runOperation } from '../src/cli.ts'
import { operations } from '../src/core/operations.ts'
import { loadOperations } from '../src/registry.ts'
import { requireSteps, type StepResult } from '../src/verify/step-cases.ts'
import { cliPath, fixture, defined } from './support/fixtures.ts'

await loadOperations()

const home = process.cwd()
const fixtures: ReturnType<typeof fixture>[] = []
afterEach(() => {
  process.chdir(home)
  process.exitCode = 0
  vi.restoreAllMocks()
  for (const f of fixtures.splice(0)) f.close()
})
function setup() {
  const f = fixture()
  fixtures.push(f)
  return f
}
function output() {
  const log = vi.spyOn(console, 'log').mockImplementation(() => {})
  const error = vi.spyOn(console, 'error').mockImplementation(() => {})
  const text = (calls: readonly (readonly unknown[])[]) =>
    calls.map((call) => call.join(' ')).join('\n')
  return { log: () => text(log.mock.calls), error: () => text(error.mock.calls) }
}
/**
 * A failed verify's result over `steps`, as requireSteps refuses them.
 * @param steps - The steps.
 * @returns A failed verify's result over `steps`, as requireSteps refuses them.
 */
function failedGate(steps: readonly Readonly<StepResult>[]): Result {
  let refusal: unknown = null
  try {
    requireSteps(steps, 'VERIFY_FAILED')
  } catch (thrown) {
    refusal = thrown
  }
  if (!(refusal instanceof ToolError)) throw new TypeError('the gate passed')
  const { code, message, details } = refusal
  return { ...result(false), error: { code, message, details, retryable: false } }
}
const result = (ok: boolean, details: unknown = null): Result => ({
  version: 1,
  ok,
  operation: 'unregistered',
  jobId: null,
  data: ok ? { passed: true } : null,
  error: ok ? null : { code: 'VERIFY_FAILED', message: 'Failed', details, retryable: false },
})

it('global flags come out of the arguments before --, and --project changes into its path', () => {
  expect(globals(['--json', 'check', '--quiet', 'links', '--', '--json'])).toEqual({
    args: ['check', 'links', '--', '--json'],
    json: true,
    quiet: true,
    project: false,
  })
  const f = setup()
  expect(globals(['--project', f.ws.root, 'doctor'])).toMatchObject({
    args: ['doctor'],
    project: true,
  })
  expect(process.cwd()).toBe(f.ws.root)
  expect(() => globals(['--project'])).toThrow('--project requires a path.')
})

it('a result prints as JSON, as one quiet word or the failed steps, or as text', () => {
  process.chdir(setup().ws.root)
  const out = output()
  printResult(result(true), true, false)
  printResult(result(true), false, true)
  const steps = [
    { step: 'format', ok: true, seconds: 1 },
    { step: 'lint', ok: false, seconds: 1, error: 'two warnings' },
  ]
  printResult(failedGate(steps), false, true)
  printResult(result(true), false, false)
  printResult(result(false), false, false)
  expect(JSON.parse(defined(out.log().split('\n')[0]))).toMatchObject({ ok: true })
  expect(out.log()).toContain(
    'PASS\nFAIL\nVERIFY_FAILED: 1 of 2 steps passed; FAIL lint; ok format\nFAIL lint: two warnings (1 s)\nFailed: lint.',
  )
  expect(out.log()).toContain('passed: true')
  expect(out.error()).toBe('VERIFY_FAILED: Failed')
})

it('a quiet pass names its job and its log, as a quiet failure names its job', () => {
  const { ws } = setup()
  process.chdir(ws.root)
  const out = output()
  const log = join(ws.root, '.tmp/godot-cli/jobs/job-1/logs/gut.log')
  printResult({ ...result(true), jobId: 'job-1', data: { log } }, false, true)
  const lines = out.log().split('\n')
  expect(lines[0]).toBe('PASS')
  expect(lines).toContain('job: job-1')
  expect(lines).toContain('log: .tmp/godot-cli/jobs/job-1/logs/gut.log')
})

it("the commit hook's failure ends with the failing step's output tail and its name, not the job", () => {
  process.chdir(setup().ws.root)
  vi.stubEnv('GIT_INDEX_FILE', '.git/index')
  const out = output()
  const noise = Array.from({ length: 200 }, (_, i) => `checked line ${i}`).join('\n')
  const steps = [
    { step: 'lint', ok: true, seconds: 1 },
    {
      step: 'format',
      ok: false,
      seconds: 1,
      error: {
        code: 'PROCESS_FAILED',
        message: 'oxfmt exited 1',
        details: { command: ['oxfmt', '--check'], output: `${noise}\ndocs/a.md is unformatted\n` },
      },
    },
  ]
  printResult({ ...failedGate(steps), jobId: 'job-1' }, false, true)
  vi.unstubAllEnvs()
  const lines = out.log().split('\n')
  const last = defined(lines.at(-1))
  expect(last).toContain('format')
  expect(last).toContain('The commit did not happen.')
  const tail = lines.slice(-4).join('\n')
  expect(tail).toContain('docs/a.md is unformatted')
  expect(tail).not.toContain('job-1')
  expect(lines.findIndex((l) => l.includes('job-1'))).toBeLessThan(
    lines.findIndex((l) => l.includes('docs/a.md is unformatted')),
  )
})

it('an operation prints its schema or its usage, or runs and sets the exit code', async () => {
  process.chdir(setup().ws.root)
  const op = defined(operations.get('job list'))
  const usage = () => 'USAGE'
  const out = output()
  await runOperation(op, ['--schema'], usage, { json: false, quiet: false })
  await runOperation(op, ['--help'], usage, { json: true, quiet: false })
  await runOperation(op, ['--help'], usage, { json: false, quiet: false })
  const schemas = defined(out.log().split('\nUSAGE')[0])
  expect(schemas).toContain('"name": "job list"')
  expect(out.log()).toMatch(/USAGE$/u)
  await runOperation(op, [], usage, { json: true, quiet: false })
  expect(process.exitCode).toBe(0)
  expect(out.log()).toContain('"operation":"job list"')
})

it('the CLI lists its operations, prints usage and dispatches an operation', async () => {
  process.chdir(setup().ws.root)
  const out = output()
  await main(['help', '--json'])
  expect(JSON.parse(out.log())).toMatchObject({ version: 1 })
  await main([])
  expect(out.log()).toContain('godot-cli')
  await main(['--json', 'job', 'list'])
  expect(out.log()).toContain('"operation":"job list","jobId":null')
})

it('a call that fails before its operation reports as JSON only when asked for JSON', () => {
  const out = output()
  reportFailure(new ToolError('INVALID_ARGUMENT', 'Bad flag', { flag: '--x' }), ['--json'])
  expect(JSON.parse(out.log())).toMatchObject({
    ok: false,
    error: { code: 'INVALID_ARGUMENT', message: 'Bad flag', details: { flag: '--x' } },
  })
  reportFailure(new Error('Broken'), ['scenario', '--', '--json'])
  reportFailure('text', [])
  expect(out.error()).toBe('INVALID_ARGUMENT: Broken\nINVALID_ARGUMENT: text')
  expect(process.exitCode).toBe(2)
})

it("a project outside the toolkit's checkout keeps its own working directory", async () => {
  const project = mkdtempSync(join(tmpdir(), 'godot-cli-cli-'))
  writeFileSync(join(project, 'project.godot'), '')
  try {
    process.chdir(project)
    const out = output()
    await main(['help', '--json'])
    expect(process.cwd()).toBe(project)
    expect(JSON.parse(out.log())).toMatchObject({ version: 1 })
  } finally {
    process.chdir(home)
    rmSync(project, { recursive: true, force: true })
  }
})

/**
 * Runs the CLI in a folder that is neither a project nor a git checkout.
 * @param args - Its arguments.
 * @returns Its exit code and what it printed.
 */
function outside(...args: readonly string[]) {
  const folder = mkdtempSync(join(tmpdir(), 'godot-cli-outside-'))
  onTestFinished(() => {
    rmSync(folder, { recursive: true, force: true })
  })
  const run = Bun.spawnSync([process.execPath, cliPath, ...args], { cwd: folder })
  return { code: run.exitCode, out: run.stdout.toString(), error: run.stderr.toString() }
}

it.each([
  [['--help'], 'doctor'],
  [[], 'doctor'],
  [['scene', 'shot', '--help'], '--resolution'],
  [['verify', '--help'], 'verify'],
  [['scene', 'shot', '--schema'], '"resolution"'],
  [['scene'], 'USAGE'],
])('outside any project, %j prints its help', (args, shown) => {
  const run = outside(...args)
  expect(run).toMatchObject({ code: 0, error: '' })
  expect(run.out).toContain(shown)
})

it.each([[['doctor']], [['a-projects-own', '--help']]])(
  'outside any project, %j asks for one',
  (args) => {
    const run = outside(...args)
    expect(run.code).toBe(2)
    expect(run.error).toStartWith('WORKSPACE_NOT_FOUND: ')
  },
)

it('selftest prints its usage before looking for a project', async () => {
  process.chdir(tmpdir())
  const out = output()
  await main(['selftest', '--help'])
  expect(out.log()).toContain('godot-cli selftest [--keep DIR] [--gut DIR]')
  expect(process.exitCode).toBe(0)
})

it('a hook prints its verdict and never fails its tool call', async () => {
  const out = output()
  await runHook('guard', () => '')
  await runHook('guard', () => 'not JSON')
  expect(out.log()).toBe('')
  expect(out.error()).toMatch(/^godot-cli hook guard: /u)
})

it("a hook's reply is printed as JSON for its host", async () => {
  const f = fixture()
  const out = output()
  try {
    const input = { cwd: f.ws.root, tool_use_id: 't', tool_input: { command: 'godot --headless' } }
    await runHook('bash-before', () => JSON.stringify(input))
    expect(JSON.parse(out.log())).toMatchObject({
      hookSpecificOutput: { permissionDecision: 'deny' },
    })
  } finally {
    f.close()
  }
})

it('a hook that fails with something other than an error prints it as text', async () => {
  const out = output()
  await runHook('guard', () => {
    // oxlint-disable-next-line eslint/no-throw-literal, typescript/only-throw-error -- the case under test: a non-Error thrown
    throw 'stdin gone'
  })
  expect(out.error()).toBe('godot-cli hook guard: stdin gone')
})

it.each([
  ['hook', '--help'],
  ['hook', 'bash-before', '--help'],
  ['--json', 'hook', '--help'],
])('godot-cli %s %s prints help without waiting on an open stdin', async (...args) => {
  const proc = Bun.spawn(['bun', cliPath, ...args], {
    cwd: setup().ws.root,
    stdin: 'pipe',
    stdout: 'pipe',
  })
  // The pipe stays open, as an agent's shell leaves it: a read of stdin would outlast the test.
  onTestFinished(() => {
    proc.kill()
  })
  const [code, text] = await Promise.all([proc.exited, new Response(proc.stdout).text()])
  expect(code).toBe(0)
  expect(text).toContain('hook')
})

it('godot-cli hook without a kind reads its input and answers nothing', () => {
  const proc = Bun.spawnSync(['bun', cliPath, 'hook'], {
    cwd: setup().ws.root,
    stdin: new TextEncoder().encode('{}'),
    stdout: 'pipe',
    stderr: 'pipe',
  })
  expect(proc.exitCode).toBe(0)
  expect(`${proc.stdout.toString()}${proc.stderr.toString()}`).toBe('')
})

it('verify --input - takes its input from piped JSON in a root-level project', () => {
  const f = fixture({
    'godot-cli.json': `${JSON.stringify({ version: 1, devShell: 'none' }, null, 2)}\n`,
  })
  fixtures.push(f)
  const proc = Bun.spawnSync(['bun', cliPath, '--json', 'verify', '--input', '-'], {
    cwd: f.ws.root,
    stdin: new TextEncoder().encode(JSON.stringify({ noGodot: true })),
    stdout: 'pipe',
  })
  // Without the piped noGodot, the gate would start Godot in a checkout setup never readied.
  expect(JSON.parse(proc.stdout.toString())).toMatchObject({ error: null, operation: 'verify' })
})
