import '../src/operations/index.ts'
import { join } from 'node:path'

import { afterEach, expect, test } from 'vitest'

import { atomicJson } from '../src/core/context.ts'
import { Job } from '../src/core/jobs.ts'
import { execute } from '../src/core/operations.ts'
import { fixture } from './fixtures.ts'

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const close of cleanup.splice(0).toReversed()) close()
})

/** A finished job of `operation` whose result is `result`, as the job's owner records it. */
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
  const data = inspected.data as { tally?: string }
  // The tally sits right after the state, near the top of the rendered record.
  expect(Object.keys(data).slice(0, 4)).toEqual(
    data.tally === undefined
      ? ['id', 'operation', 'state', 'input']
      : ['id', 'operation', 'state', 'tally'],
  )
  return data.tally
}

const passedStep = (name: string, iteration = 1) => ({
  step: `${name}${iteration > 1 ? ` #${iteration}` : ''}  host 3 checks`,
  ok: true,
  name,
  iteration,
})

test('a scenario job’s tally lists each run with its iteration, failures first', async () => {
  const failure = {
    code: 'SCENARIOS_FAILED',
    message: '1 of 3 scenario runs failed: grey_box #2.',
    details: [
      passedStep('grey_box'),
      passedStep('sentry'),
      {
        step: 'grey_box #2',
        ok: false,
        data: { name: 'grey_box', iteration: 2, ok: false },
        error: 'host 3 checks (1 failures)',
      },
    ],
  }
  expect(await tallyOf('scenario run', { error: failure })).toBe(
    '2 of 3 scenario runs passed; FAIL grey_box #2; ok grey_box #1, sentry #1',
  )
  const runs = [
    { name: 'grey_box', iteration: 1, ok: true, copies: [] },
    { name: 'late_joiner', iteration: 1, ok: true, copies: [] },
  ]
  expect(await tallyOf('scenario run', { data: { runs } })).toBe(
    '2 of 2 scenario runs passed; ok grey_box #1, late_joiner #1',
  )
  // A run that played a random seed shows it, so a failure can be replayed.
  const seeded = [{ name: 'hive', iteration: 1, seed: 42, ok: true, copies: [] }]
  expect(await tallyOf('scenario run', { data: { runs: seeded } })).toBe(
    '1 of 1 scenario runs passed; ok hive #1 (seed 42)',
  )
  // A failure recorded before steps carried their run reads its name from the step line.
  const older = { ...failure, details: [{ step: 'sentry  host 3 checks', ok: true }] }
  expect(await tallyOf('scenario run', { error: older })).toBe(
    '1 of 1 scenario runs passed; ok sentry #1',
  )
  // A job that failed before any run, or a plan, has no tally.
  const invalid = { code: 'INVALID_ARGUMENT', message: 'No.', details: null }
  expect(await tallyOf('scenario run', { error: invalid })).toBeUndefined()
  expect(await tallyOf('scenario run', { data: [{ name: 'grey_box' }] })).toBeUndefined()
})

test('verify and test jobs tally their steps and tests', async () => {
  const steps = [
    { step: 'format', ok: true },
    { step: 'types', ok: false, error: 'x' },
    { step: 'tests', ok: true },
  ]
  expect(
    await tallyOf('verify', {
      error: { code: 'VERIFY_FAILED', message: 'Failed: types', details: steps },
    }),
  ).toBe('2 of 3 steps passed; FAIL types; ok format, tests')
  expect(await tallyOf('verify', { data: { verdict: 'PASS', steps: [steps[0]] } })).toBe(
    '1 of 1 steps passed; ok format',
  )
  expect(await tallyOf('check tools', { data: [steps[0]] })).toBe('1 of 1 steps passed; ok format')
  const failed = { failed: [{ test: 'tests/hotel_test.gd', ok: false }], passed: 95 }
  expect(
    await tallyOf('test', { error: { code: 'TESTS_FAILED', message: '1 of 96', details: failed } }),
  ).toBe('95 of 96 tests passed; FAIL hotel_test')
  const named = { passed: 1, tests: ['hotel_night_test: Hotel night tests: 239 checks (4 s)'] }
  expect(await tallyOf('test', { data: named })).toBe('1 of 1 tests passed; ok hotel_night_test')
  expect(await tallyOf('test', { data: { passed: 96 } })).toBe('96 of 96 tests passed')
})

test('job wait returns a passed job as its tally alone, and its runs with details', async () => {
  const runs = Array.from({ length: 20 }, (_, i) => ({
    name: 'torch_run',
    iteration: i + 1,
    ok: true,
    copies: [{ role: 'host', ok: true, checks: 9, log: 'host.log' }],
  }))
  const { f, id } = finished('scenario run', { data: { runs } })
  const brief = await execute('job wait', { id, timeout: 10 }, f.ws.root)
  const data = brief.data as Record<string, unknown>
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
  expect(String(data['tally'])).toStartWith('20 of 20 scenario runs passed; ok torch_run #1, ')
  expect(data['details']).toBe(`job wait --details or job inspect ${id} shows its runs`)
  const full = await execute('job wait', { id, timeout: 10, details: true }, f.ws.root)
  expect(full.data).toMatchObject({ state: 'passed', result: { data: { runs } } })
  // A pass with no tally keeps its result, which is all it reports.
  const plain = finished('image sheet', { data: { sheet: 'a.png' } })
  const sheet = await execute('job wait', { id: plain.id, timeout: 10 }, plain.f.ws.root)
  expect(sheet.data).toMatchObject({ state: 'passed', result: { data: { sheet: 'a.png' } } })
})

test('job wait returns a failed verify job with its steps’ tally, leaving its processes to job inspect', async () => {
  const steps = [
    { step: 'format', ok: true },
    { step: 'docs', ok: false, error: 'over budget' },
  ]
  const failure = { code: 'VERIFY_FAILED', message: 'Failed: docs', details: steps }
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
