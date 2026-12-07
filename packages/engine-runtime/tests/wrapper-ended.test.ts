import { renameSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, expect, it, vi } from 'vitest'

import { atomicJson, Job, jobVariable, readJson, type JobRecord } from '../src/index.ts'
import { cancelRequest } from '../src/job-cancellation.ts'
import { wrapperEnded } from '../src/wrapper-ended.ts'
import { checkout } from './fixtures.ts'
import { beatAgo, foreignJob, staleLater } from './foreign-job.ts'

const closing: (() => void)[] = []
afterEach(() => {
  for (const close of closing.splice(0)) close()
})

/**
 * A wrapper job this process runs, unsettled, and its folder.
 * @returns The job.
 */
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

it('a wrapper whose owner, in another pid namespace, stopped its heartbeat has ended', () => {
  const { ws, close } = checkout()
  closing.push(close)
  const { directory } = foreignJob(ws)
  const ended = wrapperEnded(directory)
  expect(ended()).toBe(false)
  beatAgo(directory, 10 * 60_000)
  expect(ended()).toBe(false)
  expect(staleLater(ended)).toBe(true)
})

/**
 * Replaces the job's record with `text`, a new file renamed into place as a writer does.
 * @param job - The job.
 * @param text - The wrapper's new text.
 */
function rewrite(job: Job, text: string): void {
  const path = join(job.directory, 'job.json')
  writeFileSync(`${path}.tmp`, text)
  renameSync(`${path}.tmp`, path)
}

it("a wrapper whose record is torn as it is read keeps the owner it last read, and one never read hasn't ended", () => {
  const job = wrapper()
  const { namespace: _namespace, ...older } = readJson<JobRecord>(join(job.directory, 'job.json'))
  rewrite(job, '{')
  const ended = wrapperEnded(job.directory)
  expect(ended()).toBe(false)
  // A record written before records named their pid namespace.
  rewrite(job, JSON.stringify(older))
  expect(ended()).toBe(false)
  rewrite(job, '{')
  expect(ended()).toBe(false)
  rewrite(job, JSON.stringify({ ...older, state: 'passed' }))
  expect(ended()).toBe(true)
})

it("a wrapper with no record, or whose folder can't be looked in, hasn't ended", () => {
  const job = wrapper()
  expect(wrapperEnded(join(job.directory, 'logs'))()).toBe(false)
  const file = join(job.directory, 'file')
  writeFileSync(file, '')
  expect(wrapperEnded(join(file, 'job'))()).toBe(false)
})

it('a job started inside another is cancelled once that wrapper ends, saying so', () => {
  const outer = wrapper()
  vi.stubEnv(jobVariable, outer.directory)
  try {
    const inner = wrapper()
    outer.finish('passed', null)
    inner.refresh()
    expect(inner.signal.aborted).toBe(true)
    expect(inner.record.cancellation).toEqual({ kind: 'wrapper-ended' })
  } finally {
    vi.unstubAllEnvs()
  }
})
