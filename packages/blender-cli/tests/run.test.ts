import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { memoryPool, poolStatus, slotWaitVariable } from '@benfeather-skills/engine-runtime'
import { describe, expect, it, vi } from 'vitest'

import { checkout } from '../src/checkout.ts'
import { asResult, blenderRun, runLog, runRequest } from '../src/execute.ts'
import { blenderEngine, blenderPool } from '../src/limits.ts'
import { runJob } from '../src/worker.ts'
import { fakeBlender, session, until } from './fake.ts'
import { holdPool } from './held.ts'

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
      ...runRequest({ kind: 'check', name: 'audit', args: [], values: {} }, s.cwd, 5),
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

  it('a run on a Blender too old for blendkit fails BLENDER_TOO_OLD, naming its version', async () => {
    const s = session(fakeBlender())
    const ws = checkout(s.cwd)
    const request = runRequest({ kind: 'run', script: 'old.py', args: [], gpu: false }, s.cwd)
    const run = blenderRun(s, ws, request, runLog(ws, 'run'))
    await expect(run).rejects.toMatchObject({
      code: 'BLENDER_TOO_OLD',
      message: expect.stringContaining('4.5.3'),
    })
  })

  it('a run past its time fails PROCESS_TIMEOUT, its report naming the log', async () => {
    const s = session(fakeBlender())
    const ws = checkout(s.cwd)
    const request = {
      ...runRequest({ kind: 'run', script: 'slow.py', args: [], gpu: false }, s.cwd),
      timeoutMs: 200,
    }
    const log = runLog(ws, 'run')
    const result = await asResult('run', null, () => blenderRun(s, ws, request, log), s.signal)
    expect(result.error).toMatchObject({
      code: 'PROCESS_TIMEOUT',
      details: { timedOut: true, log },
    })
  })

  it("a check finds its script among blender-cli's own", () => {
    const request = runRequest({ kind: 'check', name: 'sheet', args: [], values: {} }, '/')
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
})

describe('a detached job', () => {
  it('waits its turn for engine slots, whatever ENGINE_RUNTIME_SLOT_WAIT its caller had', async () => {
    const s = session(fakeBlender())
    const ws = checkout(s.cwd)
    vi.stubEnv('BLENDER', s.env['BLENDER'])
    vi.stubEnv('BLENDER_CLI_MEMORY_FLOOR_GB', '0')
    vi.stubEnv(slotWaitVariable, '0')
    const holder = await holdPool(ws, 'bake')
    try {
      const job = runJob({ argv: ['run', 'make.py'], cwd: s.cwd }, join(s.cwd, 'marker'))
      await until(() => poolStatus(blenderPool(ws)).waiting.length === 1)
      await holder.release()
      const result = await job
      expect(result.error).toBeNull()
    } finally {
      await holder.release()
      vi.unstubAllEnvs()
    }
  })
})

it("a run claims its memory of the machine's engine memory while Blender runs, and nothing after", async () => {
  const base = session(fakeBlender())
  const s = { ...base, env: { ...base.env, ENGINE_RUNTIME_MEMORY_BUDGET_GB: '64' } }
  const ws = checkout(s.cwd)
  const request = runRequest({ kind: 'run', script: 'memory.py', args: [], gpu: false }, s.cwd)
  const report = await blenderRun(s, ws, request, runLog(ws, 'run'))
  const claim = blenderEngine(s.env).memory.claimBytes
  expect(report.output).toContain(`"slots": ${String(claim)}`)
  expect(poolStatus(memoryPool()).held).toBe(0)
})
