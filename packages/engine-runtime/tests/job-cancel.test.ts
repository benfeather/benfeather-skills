import { existsSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, expect, it, vi } from 'vitest'

import { heartbeatTiming } from '../src/heartbeat.ts'
import {
  atomicJson,
  cancelJob,
  inspectJob,
  Job,
  jobVariable,
  readJson,
  run,
  type JobRecord,
} from '../src/index.ts'
import { cancelRequest } from '../src/job-cancellation.ts'
import { checkout, until } from './fixtures.ts'
import { beatAgo, foreignJob } from './foreign-job.ts'

const closing: (() => void)[] = []
afterEach(() => {
  for (const close of closing.splice(0)) close()
})

it('a run in a job whose cancel request is already written never starts', async () => {
  const { ws, close } = checkout()
  closing.push(close)
  const job = new Job(ws, 'render', {})
  const started = join(ws.root, 'started')
  atomicJson(cancelRequest(job.directory), {})
  const running = run(['touch', started], { cwd: ws.root, env: { [jobVariable]: job.directory } })
  await expect(running).rejects.toMatchObject({ code: 'CANCELLED' })
  job.finish('failed', null)
  expect(existsSync(started)).toBe(false)
})

it('a job sees a cancel another process asks for, with nobody telling it', async () => {
  const { ws, close } = checkout()
  closing.push(close)
  const job = new Job(ws, 'render', {})
  atomicJson(cancelRequest(job.directory), {})
  expect(await until(() => job.signal.aborted)).toBe(true)
  job.finish('cancelled', null)
})

it('a cancel of a job whose owner runs in another pid namespace says it is unverified', async () => {
  const { ws, close } = checkout()
  closing.push(close)
  const { id, directory } = foreignJob(ws)
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date', 'performance'] })
  try {
    const cancelling = cancelJob(ws, id, 0)
    // Its owner beats on, unseen from here.
    for (let waited = 0; waited <= heartbeatTiming.staleMs; waited += heartbeatTiming.beatMs) {
      beatAgo(directory, 0)
      // oxlint-disable-next-line eslint/no-await-in-loop -- the clock steps a beat at a time
      await vi.advanceTimersByTimeAsync(heartbeatTiming.beatMs)
    }
    const cancelled = await cancelling
    expect(cancelled).toMatchObject({ state: 'running', unverified: { owner: true } })
  } finally {
    vi.useRealTimers()
  }
})

it('a cancel of a job whose owner, in another pid namespace, has just died waits for its heartbeat to go stale, reading it interrupted', async () => {
  const { ws, close } = checkout()
  closing.push(close)
  const { id } = foreignJob(ws)
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date', 'performance'] })
  try {
    const cancelling = cancelJob(ws, id)
    await vi.advanceTimersByTimeAsync(heartbeatTiming.staleMs + heartbeatTiming.beatMs + 1000)
    expect((await cancelling).state).toBe('interrupted')
  } finally {
    vi.useRealTimers()
  }
})

it('a request written during finalization survives the owner’s last record write', () => {
  const { ws, close } = checkout()
  closing.push(close)
  const requested = { pid: process.pid, requestedAt: new Date().toISOString() }
  const job = new Job(
    ws,
    'render',
    {},
    {
      seal: () => {
        atomicJson(cancelRequest(job.directory), requested)
        return {}
      },
    },
  )
  job.finish('cancelled', null)
  expect(inspectJob(ws, job.record.id)).toMatchObject({
    state: 'cancelled',
    cancelRequest: requested,
  })
})

it('older cancelled records remain readable with no invented attribution', () => {
  const { ws, close } = checkout()
  closing.push(close)
  const job = new Job(ws, 'render', {})
  job.finish('cancelled', null)
  const path = join(job.directory, 'job.json')
  const { cancellation: _cancellation, ...legacy } = readJson<JobRecord>(path)
  atomicJson(path, legacy)
  expect(inspectJob(ws, job.record.id)).toEqual(legacy)

  atomicJson(cancelRequest(job.directory), {})
  expect(inspectJob(ws, job.record.id)).toEqual({ ...legacy, cancelRequest: {} })
})
