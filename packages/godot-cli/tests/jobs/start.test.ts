import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

import {
  type Result,
  atomicJson,
  cleanEnv,
  inspectJob,
  launchWorker,
  readJson,
  startedJob,
  ownEnv,
} from '@benfeather-skills/engine-runtime'
import { afterEach, expect, it } from 'vitest'
import { z } from 'zod'

import { lease } from '../../src/core/locks.ts'
import { execute } from '../../src/core/operations.ts'
import { pendingError } from '../../src/jobs/start.ts'
import { loadOperations } from '../../src/registry.ts'
import { runWorker } from '../../src/workers/job.ts'
import { cliPath, defined, fixture } from '../support/fixtures.ts'
import { inProcess } from '../support/in-process.ts'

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

it('a job worker runs its request in its checkout and answers in its marker', async () => {
  const f = setup()
  const request = join(f.ws.state, 'requests/one.json')
  const marker = join(f.ws.state, 'requests/one.started.json')
  atomicJson(request, { operation: 'job list', input: {} })
  const cwd = process.cwd()
  process.chdir(f.ws.root)
  try {
    const result = await runWorker(request, marker, new AbortController().signal)
    expect(result).toMatchObject({ ok: true, operation: 'job list', data: [] })
    expect(readJson<Result>(marker)).toEqual(result)
  } finally {
    process.chdir(cwd)
  }
})

/**
 * How a job start that failed settled: the error code, and whether it did so as a job start must,
 * by returning the error with its job's ID or by the job's ID with the error in its row.
 * @param result - The result.
 * @param root - The root folder.
 * @returns How a job start that failed settled.
 */
async function startFailure(result: Result, root: string) {
  if (result.ok) {
    const { jobId } = z.looseObject({ jobId: z.string() }).parse(result.data)
    const waited = await execute('job wait', { id: jobId, timeout: 100 }, root)
    const rows = z
      .array(z.looseObject({ id: z.string(), state: z.string(), error: z.string().optional() }))
      .parse((await execute('job list', {}, root)).data)
    const row = rows.find((r) => r.id === jobId)
    return { code: row?.error, settled: waited.error === null && row?.state === 'failed' }
  }
  const details = z
    .looseObject({ details: z.unknown(), jobId: z.string() })
    .optional()
    .parse(result.error?.details)
  return {
    code: result.error?.code,
    settled: details?.details === null && /^\d{4}-/u.test(details.jobId),
  }
}

it('job start returns the error of a job that failed to start, and refuses one with no job', async () => {
  const f = setup()
  const result = await execute(
    'job start',
    { operation: 'scenario run', input: { names: ['nope'] } },
    f.ws.root,
  )
  // The worker started the job, which failed at once: the fixture has no scenario runner. Under
  // load, job start can read the marker while the job still runs and return its ID instead; the
  // job's list row then carries the same error once it settles. A loaded machine can take tens of
  // seconds to settle it, so wait until it has, not for a fixed time.
  expect(await startFailure(result, f.ws.root)).toEqual({ code: 'FILE_NOT_FOUND', settled: true })
  const invalid = await execute('job start', { operation: 'job list' }, f.ws.root)
  expect(invalid.error).toMatchObject({ code: 'INVALID_OPERATION' })
}, 120_000)

it("a job's children, a nested job start or job among them, leave its worker's marker alone", () => {
  const f = setup()
  const marker = join(f.ws.state, 'requests/parent.started.json')
  atomicJson(marker, { version: 1, jobId: 'parent-job', state: 'running' })
  // A job worker sets its marker in its environment, from which run() makes its children's.
  const env = cleanEnv({ ENGINE_RUNTIME_JOB_MARKER: marker })
  const cli = cliPath
  for (const args of [
    ['job', 'start', 'scenario run', '--', 'nope'],
    ['scenario', 'run', 'nope'],
  ]) {
    const nested = Bun.spawnSync([process.execPath, cli, '--json', ...args], {
      cwd: f.ws.root,
      env,
    })
    expect(nested.stdout.toString()).toContain('"ok":')
    expect(readJson(marker)).toEqual({ version: 1, jobId: 'parent-job', state: 'running' })
  }
})

it("a worker's marker is a job's ID, or the error its job failed to start with", () => {
  const f = setup()
  const marker = join(f.ws.state, 'marker.json')
  atomicJson(marker, { jobId: 'running-job' })
  expect(startedJob(marker)).toEqual({ jobId: 'running-job' })
  const error = { code: 'RESOURCE_BUSY', message: 'Busy.', details: 1, retryable: true }
  atomicJson(marker, { ok: false, jobId: null, error })
  expect(() => startedJob(marker)).toThrow(
    expect.objectContaining({ code: 'RESOURCE_BUSY', details: { jobId: null, details: 1 } }),
  )
})

it('a job that has not started names the lease it waits behind, while its worker runs', async () => {
  const f = setup()
  const child = spawn('sleep', ['30'])
  const release = await lease(join(f.ws.state, 'locks/workspace'), 'verify')
  cleanup.push(() => {
    child.kill('SIGKILL')
  }, release)
  const waiting = pendingError(f.ws, 'request.json', child)
  expect(waiting.message).toContain('waiting for the checkout lease, which verify (pid ')
  expect(
    z.looseObject({ waitingBehind: z.string() }).parse(waiting.details).waitingBehind,
  ).toStartWith('verify (pid ')
  // A worker that exited (not one killed by a signal, whose exit code stays null) waits on nothing.
  const done = spawn('true')
  await new Promise((resolve) => {
    done.once('exit', resolve)
  })
  const exited = pendingError(f.ws, 'request.json', done)
  expect(exited.message).toContain('inspect jobs (job list) before retrying')
  expect(existsSync(join(f.ws.state, 'locks/workspace'))).toBe(true)
})

it.each(['SIGINT', 'SIGTERM', 'SIGHUP'] as const)(
  'a detached worker records %s from an unknown sender',
  async (signal) => {
    const f = setup()
    const release = await lease(join(f.ws.state, 'locks/workspace'), 'verify')
    cleanup.push(release)
    const launch = await launchWorker({
      ws: f.ws,
      script: join(import.meta.dirname, '../../src/workers/job.ts'),
      request: { operation: 'scenario run', input: { names: ['queued'] } },
      env: cleanEnv(),
    })
    const exited = new Promise((resolve) => {
      launch.child.once('exit', resolve)
    })
    try {
      const id = defined(launch.started?.jobId)
      launch.child.kill(signal)
      expect(await exited).toBe(1)
      const record = inspectJob(f.ws, id)
      expect(record).toMatchObject({
        state: 'cancelled',
        cancellation: { kind: 'signal', signal },
        result: { error: { code: 'CANCELLED' } },
      })
      expect(record.cancelRequest).toBeUndefined()
    } finally {
      launch.child.kill('SIGKILL')
      await exited
    }
  },
)

it('job start names an operation that does not exist', async () => {
  const f = setup()
  const result = await execute('job start', { operation: 'no such op' }, f.ws.root)
  expect(result.error).toMatchObject({
    code: 'INVALID_OPERATION',
    message: expect.stringContaining('No operation no such op') as unknown,
  })
})

it('job start --again launches beside a running twin, and says so when its worker dies first', async () => {
  const f = setup()
  // A worker whose Bun can't start: it exits before it writes its marker.
  const env = { ...ownEnv(), BUN_OPTIONS: '--preload /nonexistent.ts' }
  const input = { operation: 'scenario run', input: { names: ['nope'] }, again: true }
  const result = await inProcess(f.ws.root, 'job start', input, env)
  expect(result.error).toMatchObject({ code: 'JOB_START_PENDING' })
}, 30_000)

it("job start returns a launched job's marker, and the job runs to its end", async () => {
  const f = setup()
  const result = await inProcess(f.ws.root, 'job start', { operation: 'check bare-load' }, ownEnv())
  expect(result.error).toBeNull()
  const { jobId } = z.looseObject({ jobId: z.string() }).parse(result.data)
  const waited = await execute('job wait', { id: jobId, timeout: 60 }, f.ws.root)
  expect(waited.error).toBeNull()
}, 120_000)
