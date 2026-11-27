import { existsSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, expect, it, vi } from 'vitest'

import { cancelRequest } from '../src/cancel-request.ts'
import { heartbeatTiming } from '../src/heartbeat.ts'
import { atomicJson, cancelJob, Job, jobVariable, run } from '../src/index.ts'
import { checkout } from './fixtures.ts'
import { beatAgo, foreignJob, namespaces } from './foreign-job.ts'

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

it.skipIf(!namespaces)(
  'a cancel of a job whose owner runs in another pid namespace says it is unverified',
  async () => {
    const { ws, close } = checkout()
    closing.push(close)
    const { id, directory } = foreignJob(ws)
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date', 'performance'] })
    try {
      const cancelling = cancelJob(ws, id, 0)
      // Its owner beats on, unseen from here.
      for (let waited = 0; waited <= heartbeatTiming.staleMs; waited += heartbeatTiming.beatMs) {
        beatAgo(directory, 0)
        await vi.advanceTimersByTimeAsync(heartbeatTiming.beatMs)
      }
      const cancelled = await cancelling
      expect(cancelled).toMatchObject({ state: 'running', unverified: { owner: true } })
    } finally {
      vi.useRealTimers()
    }
  },
)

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
