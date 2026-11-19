import { existsSync, readFileSync } from 'node:fs'

import { poolReport, gpuPool } from 'dev-runtime'
import { describe, expect, it } from 'vitest'

import { checkout } from '../src/checkout.ts'
import { asResult, blenderRun, runLog, runRequest } from '../src/execute.ts'
import { fakeBlender, session } from './fake.ts'

describe('a run', () => {
  it('runs the script headless in a slot, its output and log kept', async () => {
    const s = session(fakeBlender())
    const ws = checkout(s.cwd)
    const request = runRequest(
      { kind: 'run', script: 'make.py', args: ['--n', '2'], gpu: false },
      s.cwd,
    )
    const log = runLog(ws, 'run')
    const result = await asResult('run', null, () => blenderRun(s, ws, request, log), s.signal)
    expect(result.ok).toBe(true)
    expect(result.data).toMatchObject({ operation: 'run', exitCode: 0, gpu: { lease: false } })
    expect(readFileSync(log, 'utf8')).toMatch(/--python \S*make\.py -- --n 2/u)
  })

  it('a check names its own script; a failing one fails CHECK_FAILED with its report', async () => {
    const s = session(fakeBlender())
    const ws = checkout(s.cwd)
    const request = {
      ...runRequest({ kind: 'check', name: 'audit', args: [] }, s.cwd, 5),
      script: '/fail.py',
    }
    const result = await asResult(
      'audit',
      null,
      () => blenderRun(s, ws, request, runLog(ws, 'audit')),
      s.signal,
    )
    expect(result.error).toMatchObject({ code: 'CHECK_FAILED', details: { exitCode: 3 } })
  })

  it("a check finds its script among blender-dev's own", () => {
    const request = runRequest({ kind: 'check', name: 'sheet', args: [] }, '/')
    expect(existsSync(request.script)).toBe(true)
    expect(request).toMatchObject({ gpu: true, failure: 'CHECK_FAILED', timeoutMs: 900_000 })
  })

  it("runs the math libraries on one thread unless the caller's environment sets them", async () => {
    const s = session(fakeBlender())
    const ws = checkout(s.cwd)
    const request = runRequest({ kind: 'run', script: 'threads.py', args: [], gpu: false }, s.cwd)
    const env = {
      ...s.env,
      OMP_NUM_THREADS: '4',
      OPENBLAS_NUM_THREADS: undefined,
      MKL_NUM_THREADS: '',
    }
    const report = await blenderRun({ ...s, env }, ws, request, runLog(ws, 'run'))
    expect(report.output).toContain('THREADS: 4 1 1')
  })

  it('a GPU run holds the GPU lease while it runs, and gives it back', async () => {
    const s = session(fakeBlender())
    const ws = checkout(s.cwd)
    const request = runRequest({ kind: 'run', script: 'r.py', args: [], gpu: true }, s.cwd)
    const report = await blenderRun(s, ws, request, runLog(ws, 'run'))
    expect(report).toMatchObject({ gpu: { lease: true } })
    expect((poolReport(ws, gpuPool()) as { held: number }).held).toBe(0)
  })
})
