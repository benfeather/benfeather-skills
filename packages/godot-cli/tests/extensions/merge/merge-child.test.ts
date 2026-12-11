// What merge makes of a run it started in the worktree: a pass, a verdict against the branch, a
// failure with its own way out, a give-up on the machine, or no verdict at all.
import { chmodSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { ownEnv } from '@benfeather-skills/engine-runtime'
import { expect, it } from 'vitest'
import { z } from 'zod'

import { Job } from '../../../src/core/jobs.ts'
import type { Context } from '../../../src/core/operations.ts'
import {
  childPass,
  type ChildRun,
  type ChildStep,
  runChild,
} from '../../../src/extensions/merge/merge-child.ts'
import { useFixtures } from '../../support/fixtures.ts'

const fixture = useFixtures()

const step: ChildStep = {
  branch: 'agent',
  worktree: '/wt',
  what: 'Its GUT tests',
  code: 'TESTS_FAILED',
  state: 'tests-failed',
  ownCode: true,
}

const ended = (fields: Partial<ChildRun<unknown>>): ChildRun<unknown> => ({
  exitCode: 1,
  timedOut: false,
  signal: null,
  log: '/wt/gut.log',
  output: '',
  result: null,
  ...fields,
})

const reported = (code: string, retryable: boolean): ChildRun<unknown> =>
  ended({
    result: { ok: false, error: { code, message: `${code} said.`, details: { n: 1 }, retryable } },
  })

/**
 * The failure childPass throws for the run.
 * @param run - The run.
 * @param as - What it runs as.
 * @returns The failure childPass throws for the run.
 */
function failure(run: ChildRun<unknown>, as: ChildStep = step) {
  try {
    childPass(run, as)
  } catch (error) {
    return z
      .looseObject({
        code: z.string(),
        message: z.string(),
        retryable: z.boolean(),
        details: z.unknown(),
      })
      .parse(error)
  }
  throw new Error('expected the run to fail')
}

it("a run that passed gives its result's data", () => {
  const run = ended({ exitCode: 0, result: { ok: true, data: { tests: [] }, jobId: 'j' } })
  expect(childPass(run, step)).toEqual({ ok: true, data: { tests: [] }, jobId: 'j' })
})

it('a run that exited 0 without the data its step needs is no pass', () => {
  expect(failure(ended({ exitCode: 0 })).code).toBe('CHILD_RESULT_MISSING')
})

it('a run merge timed out, or a signal ended, gave no verdict: retryable, not for the branch to fix', () => {
  for (const run of [ended({ exitCode: 137, timedOut: true }), ended({ signal: 'SIGKILL' })]) {
    const error = failure(run)
    expect(['PROCESS_TIMEOUT', 'PROCESS_KILLED']).toContain(error.code)
    expect(error.retryable).toBe(true)
    expect(error.details).toMatchObject({ state: 'gate-busy' })
    expect(error.message).not.toContain('Fix it there')
  }
})

it("a verdict the run reported keeps its code and details where the step keeps the run's", () => {
  const error = failure(reported('GUT_MISSING', false))
  expect(error.code).toBe('GUT_MISSING')
  expect(error.retryable).toBe(false)
  expect(error.details).toMatchObject({ state: 'tests-failed', details: { n: 1 } })
  expect(error.message).toContain('GUT_MISSING said.')
})

it("a verdict the run reported takes the step's code where the step names its own", () => {
  const gate = { ...step, code: 'GATE_FAILED', state: 'gate-failed', ownCode: false }
  const error = failure(reported('CHECKS_FAILED', false), gate)
  expect(error.code).toBe('GATE_FAILED')
  expect(error.details).toMatchObject({ state: 'gate-failed', code: 'CHECKS_FAILED' })
})

it("a retryable failure of the run's own keeps its message and way out: it is not the machine", () => {
  const error = failure(reported('STALE_CLASS_CACHE', true))
  expect(error.code).toBe('STALE_CLASS_CACHE')
  expect(error.retryable).toBe(true)
  expect(error.details).toMatchObject({ state: 'tests-failed' })
  expect(error.message).toContain('STALE_CLASS_CACHE said.')
  expect(error.message).not.toContain('the machine')
})

it('a give-up on the machine is retryable in state gate-busy, whatever the run called it', () => {
  const error = failure(reported('LOW_MEMORY', false))
  expect(error.code).toBe('LOW_MEMORY')
  expect(error.retryable).toBe(true)
  expect(error.details).toMatchObject({ state: 'gate-busy', details: { n: 1 } })
})

it('a run that failed and reported nothing fails with the step code and its output', () => {
  const error = failure(ended({ output: 'Segmentation fault' }))
  expect(error.code).toBe('TESTS_FAILED')
  expect(error.details).toMatchObject({ state: 'tests-failed', output: 'Segmentation fault' })
})

it("a run merge starts reads the worktree's .env over the merge's own environment", async () => {
  const f = fixture({ 'project.godot': '[application]\n', '.env': 'CHECK_TEST_LIMIT=500\n' })
  // A stand-in godot-cli, run by Bun as the real one is, reporting the cap it sees.
  const self = join(f.ws.root, '.git', 'self.ts')
  writeFileSync(
    self,
    `#!${process.execPath}\nconsole.log(JSON.stringify({ version: 1, ok: true, operation: 'test', jobId: 'j', data: { limit: process.env.CHECK_TEST_LIMIT, flag: process.env.GAME_FLAG }, error: null }))\n`,
  )
  chmodSync(self, 0o755)
  const ctx: Context = {
    ws: f.ws,
    env: { ...ownEnv(), GODOT_CLI_SELF: self, CHECK_TEST_LIMIT: '999', GAME_FLAG: 'on' },
    signal: new AbortController().signal,
    job: new Job(f.ws, 'merge', {}),
  }
  const run = await runChild(ctx, {
    worktree: f.ws.root,
    tree: 'a'.repeat(40),
    args: ['test'],
    log: 'child',
    parse: (data) => ({ success: true as const, data }),
  })
  expect(run.result).toEqual({ ok: true, data: { limit: '500', flag: 'on' }, jobId: 'j' })
})

it("a .env file Bun doesn't load for the run's NODE_ENV leaves the merge's own value", async () => {
  const f = fixture({
    'project.godot': '[application]\n',
    '.env.production': 'CHECK_TEST_LIMIT=1\n',
  })
  const self = join(f.ws.root, '.git', 'self.ts')
  writeFileSync(
    self,
    `#!${process.execPath}\nconsole.log(JSON.stringify({ version: 1, ok: true, operation: 'test', jobId: 'j', data: { limit: process.env.CHECK_TEST_LIMIT }, error: null }))\n`,
  )
  chmodSync(self, 0o755)
  const ctx: Context = {
    ws: f.ws,
    env: { ...ownEnv(), GODOT_CLI_SELF: self, CHECK_TEST_LIMIT: '999', NODE_ENV: 'development' },
    signal: new AbortController().signal,
    job: new Job(f.ws, 'merge', {}),
  }
  const run = await runChild(ctx, {
    worktree: f.ws.root,
    tree: 'a'.repeat(40),
    args: ['test'],
    log: 'child',
    parse: (data) => ({ success: true as const, data }),
  })
  expect(run.result).toEqual({ ok: true, data: { limit: '999' }, jobId: 'j' })
})

/**
 * Runs a stand-in godot-cli that prints `output` (each line as given) under runChild with `parse`.
 * @param output - The output.
 * @param parse - The parse.
 * @returns What it gives.
 */
async function standIn(
  output: readonly string[],
  parse: (
    data: unknown,
  ) => Readonly<{ success: true; data: unknown }> | Readonly<{ success: false }>,
) {
  const f = fixture({ 'project.godot': '[application]\n' })
  const self = join(f.ws.root, '.git', 'self.ts')
  const lines = output.map((line) => `console.log(${JSON.stringify(line)})`).join('\n')
  writeFileSync(self, `#!${process.execPath}\n${lines}\n`)
  chmodSync(self, 0o755)
  const ctx: Context = {
    ws: f.ws,
    env: { ...ownEnv(), GODOT_CLI_SELF: self },
    signal: new AbortController().signal,
    job: new Job(f.ws, 'merge', {}),
  }
  return runChild(ctx, {
    worktree: f.ws.root,
    tree: 'a'.repeat(40),
    args: ['test'],
    log: 'child',
    parse,
  })
}

const anything = (data: unknown) => ({ success: true as const, data })

it('lines of log that start with a brace but hold no result are passed over for the one that does', async () => {
  const result = JSON.stringify({
    version: 1,
    ok: true,
    operation: 'test',
    jobId: 'j',
    data: 1,
    error: null,
  })
  const run = await standIn([result, '{ not json', '{"some":"json"}'], anything)
  expect(run.result).toEqual({ ok: true, data: 1, jobId: 'j' })
})

it('a pass whose data is not what the step needs reads as no result', async () => {
  const result = JSON.stringify({
    version: 1,
    ok: true,
    operation: 'test',
    jobId: 'j',
    data: 1,
    error: null,
  })
  const run = await standIn([result], () => ({ success: false as const }))
  expect(run.result).toBeNull()
})

it('with no stand-in named, merge runs this godot-cli itself', async () => {
  const f = fixture({ 'project.godot': '[application]\n' })
  const ctx: Context = {
    ws: f.ws,
    env: { ...ownEnv(), GODOT_CLI_SELF: '' },
    signal: new AbortController().signal,
    job: new Job(f.ws, 'merge', {}),
  }
  const run = await runChild(ctx, {
    worktree: f.ws.root,
    tree: 'a'.repeat(40),
    args: ['job', 'list'],
    log: 'child',
    parse: anything,
  })
  expect(run.exitCode).toBe(0)
  expect(run.result).toMatchObject({ ok: true })
})
