import { join } from 'node:path'

import { atomicJson, ToolError } from '@benfeather-skills/engine-runtime'
import { afterEach, expect, it } from 'vitest'
import { z } from 'zod'

import { Job } from '../../src/core/jobs.ts'
import { execute } from '../../src/core/operations.ts'
import { loadOperations } from '../../src/registry.ts'
import type { ScenarioRun } from '../../src/scenario/iteration.ts'
import { judgedPlay, passedRun } from '../../src/scenario/report.ts'
import { requireVerdict, verdictData, type Run } from '../../src/verdict/verdict.ts'
import { stepsRun } from '../../src/verify/step-cases.ts'
import { fixture } from '../support/fixtures.ts'
import { instance } from '../support/shapes.ts'

await loadOperations()

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const close of cleanup.splice(0).toReversed()) close()
})

/**
 * A finished job of `operation` whose result is `result`, as the job's owner records it.
 * @param operation - The operation.
 * @param result - The result.
 * @returns A finished job of `operation` whose result is `result`, as the job's owner records it.
 */
function finished(operation: string, result: Readonly<Record<string, unknown>>) {
  const f = fixture()
  cleanup.push(f.close)
  const job = new Job(f.ws, operation, {})
  const ok = result['error'] === undefined
  job.finish(ok ? 'passed' : 'failed', {
    version: 1,
    ok,
    operation,
    jobId: job.record.id,
    data: ok ? result['data'] : null,
    error: ok ? null : result['error'],
  })
  return { f, id: job.record.id }
}

async function tallyOf(operation: string, result: Readonly<Record<string, unknown>>) {
  const { f, id } = finished(operation, result)
  const inspected = await execute('job inspect', { id }, f.ws.root)
  const data = z.record(z.string(), z.unknown()).parse(inspected.data)
  // The tally sits right after the state, near the top of the rendered record.
  expect(Object.keys(data).slice(0, 4)).toEqual(
    data['tally'] === undefined
      ? ['id', 'operation', 'state', 'input']
      : ['id', 'operation', 'state', 'tally'],
  )
  return data['tally']
}

/**
 * A scenario run's result over `runs`, as scenario run records it: its data, or its error.
 * @param runs - The runs.
 * @returns A scenario run's result over `runs`, as scenario run records it.
 */
function scenarioResult(runs: readonly ScenarioRun[]): Readonly<Record<string, unknown>> {
  try {
    return { data: judgedPlay({ runs, reused: [] }) }
  } catch (error) {
    const { code, message, details } = instance(ToolError, error)
    return { error: { code, message, details, retryable: false } }
  }
}

it('a scenario job’s tally lists each run with its iteration, failures first', async () => {
  const run = (name: string, iteration: number, ok: boolean) => ({
    name,
    iteration,
    ok,
    copies: [],
  })
  const failed = [run('grey_box', 1, true), run('sentry', 1, true), run('grey_box', 2, false)]
  expect(await tallyOf('scenario run', scenarioResult(failed))).toBe(
    '2 of 3 scenario runs passed; FAIL grey_box #2; ok grey_box, sentry',
  )
  expect(
    await tallyOf('scenario run', scenarioResult([run('grey_box', 1, true), run('late', 1, true)])),
  ).toBe('2 of 2 scenario runs passed; ok grey_box, late')
  // A run that played a random seed shows it, so a failure can be replayed.
  const seeded = [{ ...run('hive', 1, true), seed: 42 }]
  expect(await tallyOf('scenario run', scenarioResult(seeded))).toBe(
    '1 of 1 scenario runs passed; ok hive (seed 42)',
  )
  // A job that failed before any run, a plan, or a record of an older shape has no tally.
  const invalid = { code: 'INVALID_ARGUMENT', message: 'No.', details: null }
  expect(await tallyOf('scenario run', { error: invalid })).toBeUndefined()
  expect(await tallyOf('scenario run', { data: [{ name: 'grey_box' }] })).toBeUndefined()
  expect(await tallyOf('scenario run', { data: { runs: seeded } })).toBeUndefined()
})

/**
 * An operation's failure over `run`, as requireVerdict refuses it, or its pass.
 * @param run - The run.
 * @param code - The code.
 * @returns An operation's failure over `run`, as requireVerdict refuses it, or its pass.
 */
function verdictResult(run: Run, code: string): Readonly<Record<string, unknown>> {
  try {
    return { data: verdictData(requireVerdict(run, code), run.cases) }
  } catch (error) {
    const { message, details } = instance(ToolError, error)
    return { error: { code, message, details, retryable: false } }
  }
}

it('verify and an extension’s own operation tally the verdict their result carries', async () => {
  const steps = [
    { step: 'format', ok: true, seconds: 1 },
    { step: 'types', ok: false, seconds: 1, error: 'x' },
    { step: 'tests', ok: true, seconds: 1 },
  ]
  expect(await tallyOf('verify', verdictResult(stepsRun(steps), 'VERIFY_FAILED'))).toBe(
    '2 of 3 steps passed; FAIL types; ok format, tests',
  )
  // An operation godot-cli doesn't know carries its verdict the same way, through godot-cli/extension.
  const levels = {
    noun: 'level',
    cases: [
      { name: 'crypt', ok: false },
      { name: 'hub', ok: true },
    ],
  }
  expect(await tallyOf('level sweep', verdictResult(levels, 'LEVELS_FAILED'))).toBe(
    '1 of 2 levels passed; FAIL crypt; ok hub',
  )
  const empty = { noun: 'level', cases: [], nothingToRun: 'the change reaches no level' }
  expect(await tallyOf('level sweep', verdictResult(empty, 'LEVELS_FAILED'))).toBe(
    'nothing ran: the change reaches no level',
  )
})

it('job wait returns a passed job as its tally alone, and its runs with details', async () => {
  const runs = Array.from({ length: 20 }, (_, i) => ({
    name: 'torch_run',
    iteration: i + 1,
    ok: true,
    copies: [{ role: 'host', ok: true, checks: 9, log: 'host.log' }],
  }))
  const { f, id } = finished('scenario run', scenarioResult(runs))
  const brief = await execute('job wait', { id, timeout: 10 }, f.ws.root)
  const data = z.record(z.string(), z.unknown()).parse(brief.data)
  expect(Object.keys(data)).toEqual([
    'id',
    'operation',
    'state',
    'tally',
    'startedAt',
    'finishedAt',
    'sourceChanged',
    'details',
  ])
  expect(data).toMatchObject({ id, state: 'passed', sourceChanged: false })
  expect(String(data['tally'])).toStartWith(
    '20 of 20 scenario runs passed; ok torch_run, torch_run #2, ',
  )
  expect(data['details']).toBe(`job wait --details or job inspect ${id} shows its runs`)
  const full = await execute('job wait', { id, timeout: 10, details: true }, f.ws.root)
  expect(full.data).toMatchObject({
    state: 'passed',
    result: { data: { runs: runs.map((r) => passedRun(r)) } },
  })
  // A pass with no tally keeps its result, which is all it reports.
  const plain = finished('image sheet', { data: { sheet: 'a.png' } })
  const sheet = await execute('job wait', { id: plain.id, timeout: 10 }, plain.f.ws.root)
  expect(sheet.data).toMatchObject({ state: 'passed', result: { data: { sheet: 'a.png' } } })
})

it('job wait returns a failed verify job with its steps’ tally, leaving its processes to job inspect', async () => {
  const steps = [
    { step: 'format', ok: true, seconds: 1 },
    { step: 'docs', ok: false, seconds: 1, error: 'over budget' },
  ]
  const { error: failure } = verdictResult(stepsRun(steps), 'VERIFY_FAILED')
  const { f, id } = finished('verify', { error: failure })
  const child = { pid: 1, pgid: 1, identity: 'x', active: false, command: ['gdlint', 'a.gd'] }
  atomicJson(join(f.ws.state, 'jobs', id, 'children/1.json'), child)
  const waited = (await execute('job wait', { id, timeout: 10 }, f.ws.root)).data
  expect(waited).toMatchObject({
    state: 'failed',
    tally: '1 of 2 steps passed; FAIL docs; ok format',
    result: { error: failure },
  })
  expect(waited).not.toHaveProperty('children')
  const inspected = (await execute('job inspect', { id }, f.ws.root)).data
  expect(inspected).toMatchObject({ children: { count: 1 } })
})
