import '../../src/registry.ts'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { atomicJson, Job } from 'dev-runtime'
import { steppedClock } from 'dev-runtime/testing'
import { afterEach, expect, it, vi } from 'vitest'

import { execute } from '../../src/core/operations.ts'
import { defined, fixture } from '../support/fixtures.ts'

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const close of cleanup.splice(0).toReversed()) close()
})

const DEAD_PID = 2 ** 22 + 12345
// A poll, not the minutes left of the default timeout.
const ONE_POLL_MS = 5_000

/** A running job with a step log that says it is starting. */
function jobWithLog() {
  const f = fixture()
  const job = new Job(f.ws, 'scenario run', {})
  cleanup.push(f.close, () => {
    job.finish('passed', null)
  })
  const log = job.log('step')
  mkdirSync(dirname(log), { recursive: true })
  writeFileSync(log, 'starting\n')
  return { f, job, log }
}

/** Waits on `log` with the default timeout on a stepped clock while `end` runs a minute in. */
async function waitThroughEnd(root: string, log: string, end: () => void) {
  cleanup.push(steppedClock())
  let endedAt = Number.POSITIVE_INFINITY
  setTimeout(() => {
    end()
    endedAt = Date.now()
  }, 60_000)
  const waiting = execute('wait', { file: log, pattern: '^ready' }, root)
  await vi.runAllTimersAsync()
  const result = await waiting
  return { result, lag: Date.now() - endedAt }
}

it('wait on a job’s log fails within a poll of the job failing, naming the job and its state', async () => {
  const { f, job, log } = jobWithLog()
  const { result, lag } = await waitThroughEnd(f.ws.root, log, () => {
    job.finish('failed', null)
  })
  const error = defined(result.error)
  expect(error.code).toBe('JOB_ENDED')
  expect(error.message).toContain(job.record.id)
  expect(error.message).toContain('failed')
  expect(error.details).toMatchObject({ jobId: job.record.id, state: 'failed' })
  expect(lag).toBeLessThan(ONE_POLL_MS)
})

it('wait on a job’s log still returns a line written just before the job ended', async () => {
  const { f, job, log } = jobWithLog()
  const { result } = await waitThroughEnd(f.ws.root, log, () => {
    writeFileSync(log, 'starting\nready\n')
    job.finish('passed', null)
  })
  expect(result).toMatchObject({ ok: true, data: { line: 'ready' } })
})

it('wait on a process start log fails at once when that process has exited', async () => {
  const f = fixture()
  cleanup.push(f.close)
  const log = join(f.ws.state, 'processes', 'server-1.log')
  mkdirSync(dirname(log), { recursive: true })
  writeFileSync(log, 'starting\n')
  atomicJson(join(f.ws.state, 'processes', 'server.json'), {
    name: 'server',
    pid: DEAD_PID,
    identity: 'gone',
    command: ['serve'],
    log,
    state: 'failed',
  })
  const result = await execute('wait', { file: log, pattern: '^ready', timeout: 30 }, f.ws.root)
  const error = defined(result.error)
  expect(error.code).toBe('PROCESS_ENDED')
  expect(error.message).toContain('server')
  expect(error.details).toMatchObject({ name: 'server', pid: DEAD_PID, state: 'failed' })
})

it('wait given --pid fails at once when that process has exited', async () => {
  const f = fixture()
  cleanup.push(f.close)
  f.write('run.log', 'starting\n')
  const result = await execute(
    'wait',
    { file: 'run.log', pattern: '^ready', timeout: 30, pid: DEAD_PID },
    f.ws.root,
  )
  expect(defined(result.error)).toMatchObject({ code: 'PROCESS_ENDED', details: { pid: DEAD_PID } })
})
