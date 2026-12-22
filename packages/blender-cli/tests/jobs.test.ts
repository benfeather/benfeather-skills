import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { atomicJson, Job, listJobs, readJson } from '@benfeather-skills/engine-runtime'
import { steppedClock } from '@benfeather-skills/engine-runtime/testing'
import { describe, expect, it, vi } from 'vitest'

import { checkout } from '../src/checkout.ts'
import { entryPointPath } from '../src/entry-point.ts'
import { jobStatus, pruneJobs, startJob, stopJob, waitJob } from '../src/jobs.ts'
import { runJob } from '../src/worker.ts'
import { fakeBlender, scratch, session, waitLimitMs } from './fake.ts'

describe('a job', () => {
  it('runs a command in a worker, and job wait gives its result', async () => {
    const s = session(fakeBlender())
    const ws = checkout(s.cwd)
    const started = await startJob(s, ws, {
      argv: ['run', 'job.py'],
      cwd: s.cwd,
      timeoutS: undefined,
    })
    const settled = await waitJob(s, ws, started.jobId, waitLimitMs / 1000)
    expect(settled).toMatchObject({
      operation: 'blender-cli run',
      state: 'passed',
      result: { ok: true, jobId: started.jobId, data: { exitCode: 0 } },
    })
    expect(jobStatus(ws)).toMatchObject([{ id: started.jobId, state: 'passed' }])
  })

  it('a failing run settles failed', async () => {
    const s = session(fakeBlender())
    const ws = checkout(s.cwd)
    const started = await startJob(s, ws, {
      argv: ['run', 'fail.py'],
      cwd: s.cwd,
      timeoutS: undefined,
    })
    expect(await waitJob(s, ws, started.jobId, waitLimitMs / 1000)).toMatchObject({
      state: 'failed',
      result: { error: { code: 'BLENDER_FAILED' } },
    })
  })

  it('job cancel stops a running job through its worker, which settles it', async () => {
    const s = session(fakeBlender())
    const ws = checkout(s.cwd)
    const { jobId } = await startJob(s, ws, { argv: ['run', 'slow.py'], cwd: s.cwd })
    await expect
      .poll(() => jobStatus(ws, jobId))
      .toMatchObject({
        state: 'running',
      })
    const stopped = await stopJob(ws, jobId)
    expect(stopped).toMatchObject({
      id: jobId,
      state: expect.not.stringMatching(/running|queued/u),
    })
  })

  it('only a run or a check starts', async () => {
    const s = session(fakeBlender())
    await expect(startJob(s, checkout(s.cwd), { argv: ['doctor'], cwd: s.cwd })).rejects.toThrow(
      /run or a check/u,
    )
  })
})

/**
 * A Bun preload that holds a worker for `ms` before it exits `code`, never making its job.
 * @param ms - How long it holds the worker.
 * @param code - The code it exits with.
 * @returns The preload's source.
 */
function stalled(ms: number, code: number): string {
  const file = join(scratch(), 'stall.ts')
  writeFileSync(
    file,
    `Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ${ms}); process.exit(${code})\n`,
  )
  return file
}

describe('a job that never starts', () => {
  it('fails JOB_NOT_STARTED with the exit of a worker that exits first', async () => {
    const s = session(fakeBlender())
    const env = { ...s.env, BUN_OPTIONS: `--preload ${stalled(0, 7)}` }
    await expect(
      startJob({ ...s, env }, checkout(s.cwd), { argv: ['run', 'job.py'], cwd: s.cwd }),
    ).rejects.toMatchObject({ code: 'JOB_NOT_STARTED', message: /exited 7/u })
  })

  it('fails JOB_NOT_STARTED, naming its request, when the worker is silent past the wait', async () => {
    const s = session(fakeBlender())
    const env = { ...s.env, BUN_OPTIONS: `--preload ${stalled(2000, 0)}` }
    const restore = steppedClock()
    try {
      const starting = startJob({ ...s, env }, checkout(s.cwd), {
        argv: ['run', 'job.py'],
        cwd: s.cwd,
      })
      const [failure] = await Promise.allSettled([starting, vi.runAllTimersAsync()])
      expect(failure).toMatchObject({
        status: 'rejected',
        reason: {
          code: 'JOB_NOT_STARTED',
          message: expect.not.stringMatching(/exited/u),
        },
      })
    } finally {
      restore()
    }
  })
})

describe("a checkout's jobs", () => {
  it('keep the newest settled ones as a new one starts, and every running one', () => {
    const s = session(fakeBlender())
    const ws = checkout(s.cwd)
    const running = new Job(ws, 'blender-cli run', {})
    const settled = Array.from({ length: 40 }, () => {
      const job = new Job(ws, 'blender-cli run', {})
      job.finish('passed', null)
      return job.record.id
    })
    try {
      pruneJobs(ws, listJobs(ws))
      const kept = new Set(listJobs(ws).map((job) => job.id))
      expect(kept.has(running.record.id)).toBe(true)
      expect(kept.has(settled.at(-1) ?? '')).toBe(true)
      expect(kept.has(settled[0] ?? '')).toBe(false)
    } finally {
      running.finish('passed', null)
    }
  })
})

describe('the job worker', () => {
  it('answers a request for anything but a run or a check with its failure, in the marker', async () => {
    const s = session(fakeBlender())
    const marker = join(scratch(), 'started.json')
    const result = await runJob({ argv: ['doctor'], cwd: s.cwd }, marker)
    expect(result).toMatchObject({ ok: false, error: { code: 'INVALID_ARGUMENT' } })
    expect(readJson(marker)).toEqual(result)
  })

  it('started without its request and marker, exits non-zero naming its usage', async () => {
    const worker = Bun.spawn([process.execPath, entryPointPath('worker')], {
      stdout: 'ignore',
      stderr: 'pipe',
    })
    expect(await worker.exited).not.toBe(0)
    expect(await new Response(worker.stderr).text()).toMatch(/usage: worker\.ts REQUEST MARKER/u)
  })
})

describe('a running job', () => {
  it('reads as waiting while it waits its turn, and a wait past the timeout says what for', async () => {
    const s = session(fakeBlender())
    const ws = checkout(s.cwd)
    const job = new Job(ws, 'blender-cli run', {})
    const done = job.waitFor(1, 'gpu')
    try {
      expect(jobStatus(ws, job.record.id)).toMatchObject({
        id: job.record.id,
        state: 'running',
        waiting: expect.stringMatching(/GPU lease/u),
        result: null,
      })
      await expect(waitJob(s, ws, job.record.id, 0)).rejects.toMatchObject({
        code: 'JOB_WAIT_TIMEOUT',
        message: /GPU lease/u,
        retryable: true,
      })
      done()
      await expect(waitJob(s, ws, job.record.id, 0)).rejects.toMatchObject({
        code: 'JOB_WAIT_TIMEOUT',
        message: expect.not.stringMatching(/waiting/u),
      })
    } finally {
      job.finish('passed', null)
    }
  })
})

describe('job wait', () => {
  it('returns a job whose owner dies within a poll, not at its timeout', async () => {
    const s = session(fakeBlender())
    const ws = checkout(s.cwd)
    const job = new Job(ws, 'blender-cli run', {})
    const restore = steppedClock()
    try {
      let diedAt = Number.POSITIVE_INFINITY
      setTimeout(() => {
        atomicJson(join(job.directory, 'job.json'), { ...job.record, pid: 2 ** 22 + 12345 })
        diedAt = Date.now()
      }, 60_000)
      const waiting = waitJob(s, ws, job.record.id, 540)
      await vi.runAllTimersAsync()
      expect(await waiting).toMatchObject({ id: job.record.id, state: 'interrupted' })
      // A poll, not the minutes left of the timeout.
      expect(Date.now() - diedAt).toBeLessThan(5_000)
    } finally {
      restore()
      job.finish('passed', null)
    }
  })
})
