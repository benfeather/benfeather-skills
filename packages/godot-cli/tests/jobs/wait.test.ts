import { join } from 'node:path'

import { atomicJson, run } from '@benfeather-skills/engine-runtime'
import { steppedClock } from '@benfeather-skills/engine-runtime/testing'
import { afterEach, expect, it, vi } from 'vitest'
import { z } from 'zod'

import { Job } from '../../src/core/jobs.ts'
import { execute } from '../../src/core/operations.ts'
import { loadOperations } from '../../src/registry.ts'
import { stepsVerdict } from '../../src/verify/step-cases.ts'
import { cliPath, defined, fixture } from '../support/fixtures.ts'
import { resultShape } from '../support/shapes.ts'

await loadOperations()

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const close of cleanup.splice(0).toReversed()) close()
})

it('job wait returns a job once it finishes, summarised with its tally', async () => {
  const f = fixture()
  cleanup.push(f.close)
  const job = new Job(f.ws, 'verify', {})
  setTimeout(() => {
    job.finish('failed', {
      version: 1,
      ok: false,
      operation: 'verify',
      jobId: job.record.id,
      data: null,
      error: {
        code: 'VERIFY_FAILED',
        message: 'Failed: types',
        details: stepsVerdict([{ step: 'types', ok: false, seconds: 1, error: 'x' }]),
        retryable: false,
      },
    })
  }, 300)
  const started = Date.now()
  const result = await execute('job wait', { id: job.record.id, timeout: 10 }, f.ws.root)
  expect(Date.now() - started).toBeLessThan(5000)
  expect(result.ok).toBe(true)
  expect(result.data).toMatchObject({
    id: job.record.id,
    state: 'failed',
    tally: '0 of 1 steps passed; FAIL types',
    artifacts: { count: 0 },
  })
})

it('job wait without a timeout flag stays with a several-minute scenario until it passes', async () => {
  const f = fixture()
  cleanup.push(f.close)
  const job = new Job(f.ws, 'scenario run', { names: ['sightseer_third'], render: 'gpu' })
  cleanup.push(steppedClock())
  setTimeout(() => {
    job.finish('passed', null)
  }, 180_000)

  const waiting = execute('job wait', { id: job.record.id }, f.ws.root)
  await vi.runAllTimersAsync()
  expect(await waiting).toMatchObject({
    ok: true,
    data: { id: job.record.id, state: 'passed' },
  })
})

it('job wait fails at its timeout naming the job and its state, and returns an orphan at once', async () => {
  const f = fixture()
  cleanup.push(f.close)
  const job = new Job(f.ws, 'scenario run', {})
  const timeout = 0.03
  const wait = await run(
    [
      process.execPath,
      cliPath,
      'job',
      'wait',
      job.record.id,
      '--timeout',
      String(timeout),
      '--json',
    ],
    { cwd: f.ws.root },
  )
  expect(wait.exitCode).toBe(1)
  const result = resultShape.parse(JSON.parse(wait.output))
  expect(result.ok).toBe(false)
  const error = defined(result.error)
  expect(error).toMatchObject({ code: 'JOB_WAIT_TIMEOUT', retryable: true })
  const retryCommand = `godot-cli job wait ${job.record.id}`
  expect(error.message).toMatch(/timed out/iu)
  expect(error.message).toContain(`Job ${job.record.id} (scenario run) is still running`)
  expect(error.message).toContain(retryCommand)
  expect(error.details).toMatchObject({
    id: job.record.id,
    state: 'running',
    finishedAt: null,
    timeoutSeconds: timeout,
    retryCommand,
  })
  job.finish('passed', null)
  const retried = await execute('job wait', { id: job.record.id }, f.ws.root)
  expect(retried.ok).toBe(true)
  expect(retried.data).toMatchObject({ id: job.record.id, state: 'passed' })

  // A job whose owner died is interrupted, not waited on.
  const orphan = new Job(f.ws, 'scenario run', {})
  const path = join(orphan.directory, 'job.json')
  atomicJson(path, { ...orphan.record, pid: 2 ** 22 + 12345, identity: 'gone' })
  const settled = await execute('job wait', { id: orphan.record.id, timeout: 10 }, f.ws.root)
  expect(settled.data).toMatchObject({ state: 'interrupted' })
})

/**
 * Waits on `id` with the default timeout on a stepped clock while `end` settles it a minute in, and
 * returns the wait's result and how long it outlived the end.
 * @param root - The root folder.
 * @param id - The ID.
 * @param end - How it ended.
 * @returns What it gives.
 */
async function waitThroughEnd(root: string, id: string, end: () => void) {
  cleanup.push(steppedClock())
  let endedAt = Number.POSITIVE_INFINITY
  setTimeout(() => {
    end()
    endedAt = Date.now()
  }, 60_000)
  const waiting = execute('job wait', { id }, root)
  await vi.runAllTimersAsync()
  const result = await waiting
  return { result, lag: Date.now() - endedAt }
}

// A poll, not the minutes left of the default timeout.
const ONE_POLL_MS = 5_000

it.each([
  [
    'failed',
    (job: Job) => {
      job.finish('failed', null)
    },
  ],
  [
    'cancelled',
    (job: Job) => {
      job.finish('cancelled', null)
    },
  ],
  [
    'interrupted',
    (job: Job) => {
      atomicJson(join(job.directory, 'job.json'), {
        ...job.record,
        pid: 2 ** 22 + 12345,
        identity: 'gone',
      })
    },
  ],
] as const)(
  'job wait returns a job that ends %s within a poll, not at its timeout',
  async (state, end) => {
    const f = fixture()
    cleanup.push(f.close)
    const job = new Job(f.ws, 'scenario run', {})
    cleanup.push(() => {
      job.finish('passed', null)
    })
    const { result, lag } = await waitThroughEnd(f.ws.root, job.record.id, () => {
      end(job)
    })
    expect(result).toMatchObject({ ok: true, data: { id: job.record.id, state } })
    expect(lag).toBeLessThan(ONE_POLL_MS)
  },
)

it('job list names what a job queued for the GPU lease waits on', async () => {
  const f = fixture()
  cleanup.push(f.close)
  const job = new Job(f.ws, 'scenario run', {})
  const done = job.waitFor(0, 'gpu')
  const result = await execute('job list', {}, f.ws.root)
  const row = defined(z.array(z.record(z.string(), z.unknown())).parse(result.data)[0])
  expect(row).toMatchObject({ id: job.record.id, waiting: { slots: 0, gpu: true } })
  expect(row['waitingFor']).toMatch(/^waiting since \S+ for the GPU lease, which /u)
  done()
  job.finish('passed', {
    version: 1,
    ok: true,
    operation: 'scenario run',
    jobId: job.record.id,
    data: null,
    error: null,
  })
  const settled = await execute('job list', {}, f.ws.root)
  expect(
    defined(z.array(z.record(z.string(), z.unknown())).parse(settled.data)[0]),
  ).not.toHaveProperty('waitingFor')
})

it('job wait --logs gives the finished job beside its logs', async () => {
  const f = fixture()
  cleanup.push(f.close)
  const job = new Job(f.ws, 'verify', {})
  job.finish('passed', null)
  const result = await execute('job wait', { id: job.record.id, logs: true }, f.ws.root)
  expect(result.data).toMatchObject({
    job: { id: job.record.id },
    logs: expect.any(Object) as unknown,
  })
})
