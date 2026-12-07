import { join } from 'node:path'

import { atomicJson, Job } from '@benfeather-skills/engine-runtime'
import { steppedClock } from '@benfeather-skills/engine-runtime/testing'
import { describe, expect, it, vi } from 'vitest'

import { checkout } from '../src/checkout.ts'
import { jobStatus, startJob, waitJob } from '../src/jobs.ts'
import { fakeBlender, session } from './fake.ts'

describe('a job', () => {
  it('runs a command in a worker, and job wait gives its result', async () => {
    const s = session(fakeBlender())
    const ws = checkout(s.cwd)
    const started = (await startJob(s, ws, {
      argv: ['run', 'job.py'],
      cwd: s.cwd,
      timeoutS: undefined,
    })) as {
      jobId: string
    }
    const settled = await waitJob(s, ws, started.jobId, 30)
    expect(settled).toMatchObject({
      operation: 'blender-dev run',
      state: 'passed',
      result: { ok: true, jobId: started.jobId, data: { exitCode: 0 } },
    })
    expect(jobStatus(ws)).toMatchObject([{ id: started.jobId, state: 'passed' }])
  })

  it('a failing run settles failed', async () => {
    const s = session(fakeBlender())
    const ws = checkout(s.cwd)
    const started = (await startJob(s, ws, {
      argv: ['run', 'fail.py'],
      cwd: s.cwd,
      timeoutS: undefined,
    })) as {
      jobId: string
    }
    expect(await waitJob(s, ws, started.jobId, 30)).toMatchObject({
      state: 'failed',
      result: { error: { code: 'BLENDER_FAILED' } },
    })
  })

  it('only a run or a check starts', async () => {
    const s = session(fakeBlender())
    await expect(startJob(s, checkout(s.cwd), { argv: ['doctor'], cwd: s.cwd })).rejects.toThrow(
      /run or a check/u,
    )
  })
})

describe('job wait', () => {
  it('returns a job whose owner dies within a poll, not at its timeout', async () => {
    const s = session(fakeBlender())
    const ws = checkout(s.cwd)
    const job = new Job(ws, 'blender-dev run', {})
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
