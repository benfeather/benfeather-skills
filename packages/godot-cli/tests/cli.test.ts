import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { git, type Result, ToolError } from 'dev-runtime'
import { afterEach, expect, it, vi } from 'vitest'

import { globals, main, printResult, reportFailure, runHook, runOperation } from '../src/cli.ts'
import { operations } from '../src/core/operations.ts'
import { requireSteps, type StepResult } from '../src/verify/step-cases.ts'
import { fixture, defined, inSubfolder, projectFolderName } from './support/fixtures.ts'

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
/** A failed verify's result over `steps`, as requireSteps refuses them. */
function failedGate(steps: readonly Readonly<StepResult>[]): Result {
  try {
    requireSteps(steps, 'VERIFY_FAILED')
  } catch (thrown) {
    const { code, message, details } = thrown as ToolError
    return { ...result(false), error: { code, message, details, retryable: false } }
  }
  throw new Error('the gate passed')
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
  const log = join(ws.root, '.tmp/godot-dev/jobs/job-1/logs/gut.log')
  printResult({ ...result(true), jobId: 'job-1', data: { log } }, false, true)
  const lines = out.log().split('\n')
  expect(lines[0]).toBe('PASS')
  expect(lines).toContain('job: job-1')
  expect(lines).toContain('log: .tmp/godot-dev/jobs/job-1/logs/gut.log')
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
  const op = defined(operations.get('config schema'))
  const usage = () => Promise.resolve('USAGE')
  const out = output()
  await runOperation(op, ['--schema'], usage, { json: false, quiet: false })
  await runOperation(op, ['--help'], usage, { json: true, quiet: false })
  await runOperation(op, ['--help'], usage, { json: false, quiet: false })
  const schemas = defined(out.log().split('\nUSAGE')[0])
  expect(schemas).toContain('"name": "config schema"')
  expect(out.log()).toMatch(/USAGE$/u)
  await runOperation(op, [], usage, { json: true, quiet: false })
  expect(process.exitCode).toBe(0)
  expect(out.log()).toContain('"operation":"config schema"')
})

it('the CLI lists its operations, prints usage and dispatches an operation', async () => {
  process.chdir(setup().ws.root)
  const out = output()
  await main(['help', '--json'])
  expect(JSON.parse(out.log())).toMatchObject({ version: 1 })
  await main([])
  expect(out.log()).toContain('godot-dev')
  await main(['--json', 'config', 'schema'])
  expect(out.log()).toContain('"operation":"config schema","jobId":null')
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
  const project = mkdtempSync(join(tmpdir(), 'godot-dev-cli-'))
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

it('a hook prints its verdict and never fails its tool call', async () => {
  const out = output()
  await runHook('guard', () => '')
  await runHook('guard', () => 'not JSON')
  expect(out.log()).toBe('')
  expect(out.error()).toMatch(/^godot-dev hook guard: /u)
})

/**
 * A subfolder project whose extension fails to load, `path` staged in its repository, with the
 * shell in the project's folder, as its commit hook runs.
 */
function brokenProject(path: string): void {
  const f = fixture(
    inSubfolder({
      'godot-dev.json': JSON.stringify({ version: 1, devShell: 'none', extensions: ['broken.ts'] }),
      'broken.ts': "throw new Error('This extension is broken.')\n",
    }),
  )
  fixtures.push(f)
  f.write(path, 'changed\n')
  git(f.ws.root, ['add', path])
  process.chdir(join(f.ws.root, projectFolderName))
}

it("the commit hook's command passes a commit outside a subfolder project whose extension fails to load", async () => {
  brokenProject('README.md')
  const out = output()
  await main(['verify', '--quiet', '--staged'])
  expect(out.log()).toMatch(/^PASS/u)
  expect(out.error()).toBe('')
})

it("the commit hook's command fails a commit in a project whose extension fails to load", async () => {
  brokenProject(`${projectFolderName}/main.gd`)
  await expect(main(['verify', '--quiet', '--staged'])).rejects.toThrow('This extension is broken.')
})

it('verify --help prints its usage on a commit outside a subfolder project, not a pass', async () => {
  const f = fixture(inSubfolder())
  fixtures.push(f)
  f.write('README.md', 'changed\n')
  git(f.ws.root, ['add', 'README.md'])
  process.chdir(join(f.ws.root, projectFolderName))
  const out = output()
  await main(['verify', '--staged', '--help'])
  expect(out.log()).toContain('--staged')
  expect(out.log()).not.toContain(`${projectFolderName}/`)
})
