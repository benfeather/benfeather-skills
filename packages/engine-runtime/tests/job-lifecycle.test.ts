import { mkdirSync, renameSync } from 'node:fs'
import { join } from 'node:path'

import { freshLoad } from '@benfeather-skills/vitest-setup/fresh-load'
import { afterEach, expect, it, vi } from 'vitest'

import { Job, readJson, type JobRecord } from '../src/index.ts'
import { ShutdownError } from '../src/job-cancellation.ts'
import { runningJob } from '../src/jobs.ts'
import { checkout } from './fixtures.ts'

const closing: (() => void)[] = []
afterEach(() => {
  for (const close of closing.splice(0)) close()
})

function scratch() {
  const { ws, close } = checkout()
  closing.push(close)
  return ws
}

const saved = (job: Job) => readJson<JobRecord>(join(job.directory, 'job.json'))

it('a queued job runs from begin(), on the sources as they are then, and begins once', () => {
  const ws = scratch()
  let reads = 0
  const job = new Job(ws, 'render', {}, { queued: true, provenance: () => ++reads })
  expect(saved(job)).toMatchObject({ state: 'queued', provenance: null })
  expect(saved(job).queuedAt).toEqual(expect.any(String))
  job.begin()
  expect(saved(job)).toMatchObject({ state: 'running', provenance: 1 })
  job.begin()
  expect(saved(job).provenance).toBe(1)
  job.finish('passed', null)

  const unhooked = new Job(ws, 'render', {}, { queued: true })
  unhooked.begin()
  expect(saved(unhooked)).toMatchObject({ state: 'running', provenance: null })
  unhooked.finish('passed', null)
})

it('a job that ends in its queue ran on no sources, so none changed under it', () => {
  let reads = 0
  const job = new Job(scratch(), 'render', {}, { queued: true, provenance: () => ++reads })
  job.finish('cancelled', null)
  expect(saved(job)).toMatchObject({ state: 'cancelled', provenance: 1, sourceChanged: false })
})

it('a job waits for engine slots, the GPU and memory at once, until each wait is given up', () => {
  const job = new Job(scratch(), 'render', {})
  const slots = job.waitFor(2)
  const gpu = job.waitFor(1, 'gpu')
  const memory = job.waitFor(1024, 'memory')
  expect(saved(job).waiting).toMatchObject({ slots: 2, gpu: true, memory: 1024 })
  gpu()
  gpu()
  expect(saved(job).waiting).toMatchObject({ slots: 2, memory: 1024 })
  expect(saved(job).waiting).not.toHaveProperty('gpu')
  memory()
  slots()
  expect(saved(job)).not.toHaveProperty('waiting')
  job.finish('passed', null)
})

it('a job following its copy writes there, its artifacts and final provenance carried over', () => {
  const ws = scratch()
  let reads = 0
  const job = new Job(ws, 'render', {}, { provenance: () => ++reads })
  const log = job.log('build')
  job.artifact('/elsewhere/out.png')
  const original = job.directory
  const copy = join(ws.state, 'copies', 'job')
  mkdirSync(join(ws.state, 'copies'), { recursive: true })
  const remove = vi.fn<() => void>(() => {
    renameSync(original, copy)
  })
  job.followCopy(copy, remove, { adoptedFrom: 'worktree' })
  expect(remove).toHaveBeenCalledOnce()
  expect(runningJob(copy)).toBe(job)
  expect(runningJob(original)).toBeUndefined()
  expect(saved(job)).toMatchObject({
    adoptedFrom: 'worktree',
    artifacts: [join(copy, log.slice(original.length)), '/elsewhere/out.png'],
  })
  job.finish('passed', null)
  expect(saved(job)).toMatchObject({ provenance: 1, finalProvenance: 2, sourceChanged: true })
})

it('a job follows its copy with no adoption fields of its own', () => {
  const ws = scratch()
  const job = new Job(ws, 'render', {})
  const copy = join(ws.state, 'copy')
  job.followCopy(copy, () => {
    renameSync(job.directory, copy)
  })
  job.finish('passed', null)
  expect(saved(job)).toMatchObject({ state: 'passed', sourceChanged: false })
})

it('sources unreadable at the end record the failure as their provenance, so the job reads sourceChanged', () => {
  const ws = scratch()
  for (const thrown of [new Error('gone mid-hash'), 'gone']) {
    let first = true
    const provenance = () => {
      if (first) {
        first = false
        return 'hash'
      }
      // oxlint-disable-next-line typescript/only-throw-error -- the case under test: a hook that throws a non-Error
      throw thrown
    }
    const job = new Job(ws, 'render', {}, { provenance })
    job.finish('passed', null)
    expect(saved(job)).toMatchObject({
      finalProvenance: { error: expect.stringContaining('gone') },
      sourceChanged: true,
    })
  }
})

it("a job stopped by its process's shutdown records the shutdown as its cancellation", () => {
  const job = new Job(scratch(), 'render', {})
  const shutdown = new AbortController()
  shutdown.abort(new ShutdownError({ kind: 'signal', signal: 'SIGTERM' }))
  job.cancel()
  job.finish('failed', null, shutdown.signal)
  expect(saved(job)).toMatchObject({
    state: 'cancelled',
    cancellation: { kind: 'signal', signal: 'SIGTERM' },
  })
})

it("a dedicated job worker's jobs say so, for job cancel to signal it", async () => {
  const fresh = await freshLoad(() => import('../src/jobs.ts'))
  fresh.dedicateToJob()
  const job = new fresh.Job(scratch(), 'render', {})
  expect(saved(job).dedicated).toBe(true)
  job.finish('passed', null)
})
