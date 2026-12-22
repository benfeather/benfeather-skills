// Jobs queued for the checkout lease, a start that would duplicate one, and evidence pin's default.
import { join } from 'node:path'

import { listJobs } from '@benfeather-skills/engine-runtime'
import { afterEach, expect, it } from 'vitest'

import { Job } from '../../src/core/jobs.ts'
import { lease } from '../../src/core/locks.ts'
import { execute, operations } from '../../src/core/operations.ts'
import { latestEvidence } from '../../src/jobs/evidence.ts'
import { sameJob } from '../../src/jobs/start.ts'
import { loadOperations } from '../../src/registry.ts'
import { fixture, defined, unhurriedS } from '../support/fixtures.ts'

await loadOperations()

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const close of cleanup.splice(0).toReversed()) close()
})
function setup() {
  const f = fixture()
  cleanup.push(f.close)
  return f
}

it('a job waiting for the checkout lease is queued, and job wait and job cancel take its ID', async () => {
  const f = setup()
  const release = await lease(join(f.ws.state, 'locks/workspace'), 'verify')
  cleanup.push(release)
  const running = execute('scenario run', { names: ['nope'], wait: unhurriedS }, f.ws.root)
  let queued = listJobs(f.ws)[0]
  while (queued === undefined) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- a poll: each look follows the last
    await Bun.sleep(20)
    queued = listJobs(f.ws)[0]
  }
  expect(queued).toMatchObject({ operation: 'scenario run', state: 'queued' })
  expect(typeof queued.queuedAt).toBe('string')
  const waited = await execute('job wait', { id: queued.id, timeout: 0.1 }, f.ws.root)
  expect(waited.error?.message).toContain('is still queued')
  // A second start of the same run returns the queued job rather than queue another.
  const again = await execute(
    'job start',
    { operation: 'scenario run', input: { names: ['nope'], wait: unhurriedS } },
    f.ws.root,
  )
  expect(again.data).toMatchObject({ jobId: queued.id, state: 'queued', alreadyStarted: true })
  const cancelled = await execute('job cancel', { id: queued.id, wait: unhurriedS }, f.ws.root)
  expect(cancelled.data).toMatchObject({
    state: 'cancelled',
    cancellation: { kind: 'job-request' },
    cancelRequest: { pid: process.pid },
  })
  expect((await running).error?.code).toBe('CANCELLED')
})

it('the same operation and input, settled or not, is a duplicate only while unsettled', () => {
  const f = setup()
  const request = { operation: 'scenario run', input: { names: ['a'] } }
  expect(sameJob(f.ws, request)).toBeNull()
  const job = new Job(f.ws, 'scenario run', { ...request.input, names: ['b'] }, { queued: true })
  expect(sameJob(f.ws, request)).toBeNull()
  const parsed = new Job(
    f.ws,
    'scenario run',
    defined(operations.get('scenario run')).schema.parse(request.input),
    { queued: true },
  )
  expect(sameJob(f.ws, request)).toEqual({ jobId: parsed.record.id, state: 'queued' })
  parsed.begin()
  expect(sameJob(f.ws, request)?.state).toBe('running')
  parsed.finish('passed', {})
  job.finish('failed', {})
  expect(sameJob(f.ws, request)).toBeNull()
})

it('evidence pin with no IDs takes the latest passed verify and the scenario runs since', async () => {
  const f = setup()
  expect(() => latestEvidence(f.ws)).toThrow('pass the IDs job list shows')
  const early = new Job(f.ws, 'scenario run', {})
  early.finish('passed', {})
  await Bun.sleep(5)
  const gate = new Job(f.ws, 'verify', {})
  gate.finish('passed', {})
  await Bun.sleep(5)
  const run = new Job(f.ws, 'scenario run', {})
  run.finish('passed', {})
  const failed = new Job(f.ws, 'scenario run', {})
  failed.finish('failed', {})
  expect(latestEvidence(f.ws)).toEqual([gate.record.id, run.record.id])
})
