import { utimesSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, expect, it } from 'vitest'

import { atomicJson, Job, readJson, type JobRecord } from '../src/index.ts'
import { cancelRequest } from '../src/job-cancellation.ts'
import { wrapperEnded } from '../src/wrapper-ended.ts'
import { checkout } from './fixtures.ts'
import { beatAgo, foreignJob, namespaces, staleLater } from './foreign-job.ts'

const closing: (() => void)[] = []
afterEach(() => {
  for (const close of closing.splice(0)) close()
})

/** A wrapper job this process runs, unsettled, and its folder. */
function wrapper(): Job {
  const { ws, close } = checkout()
  const job = new Job(ws, 'network run', {})
  closing.push(() => {
    job.finish('passed', null)
    close()
  })
  return job
}

it('a wrapper still running has not ended', () => {
  expect(wrapperEnded(wrapper().directory)()).toBe(false)
})

it('a wrapper asked to cancel has ended', () => {
  const job = wrapper()
  const ended = wrapperEnded(job.directory)
  atomicJson(cancelRequest(job.directory), {})
  expect(ended()).toBe(true)
})

it('a wrapper rewritten as settled within the same mtime has ended', () => {
  const job = wrapper()
  const path = join(job.directory, 'job.json')
  // A whole second, which utimes sets exactly, so both writes share one mtime.
  const at = new Date(Math.floor(Date.now() / 1000) * 1000)
  utimesSync(path, at, at)
  const ended = wrapperEnded(job.directory)
  expect(ended()).toBe(false)
  atomicJson(path, { ...readJson<JobRecord>(path), state: 'cancelled' })
  utimesSync(path, at, at)
  expect(ended()).toBe(true)
})

it.skipIf(!namespaces)(
  'a wrapper whose owner, in another pid namespace, stopped its heartbeat has ended',
  () => {
    const { ws, close } = checkout()
    closing.push(close)
    const { directory } = foreignJob(ws)
    const ended = wrapperEnded(directory)
    expect(ended()).toBe(false)
    beatAgo(directory, 10 * 60_000)
    expect(ended()).toBe(false)
    expect(staleLater(ended)).toBe(true)
  },
)
