import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import {
  gpuPool,
  memoryPool,
  poolReport,
  poolStatus,
  slotWaitVariable,
  takeSlots,
  withGpu,
  withSlots,
  type Workspace,
} from 'dev-runtime'
import { describe, expect, it, vi } from 'vitest'

import { checkout } from '../src/checkout.ts'
import { asResult, blenderRun, runLog, runRequest } from '../src/execute.ts'
import { blenderMemory, blenderPool } from '../src/limits.ts'
import { runJob } from '../src/worker.ts'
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

/**
 * The cycle a GPU run must not join, with both waits in place: a software render run holds the
 * pool's one slot, and the GPU's holder, holding the whole GPU, waits for that slot. Gives the
 * wrapper's grant and the holder's run, which draws once the wrapper lets its slot go.
 */
async function slotHeldUnderGpuWait(ws: Workspace) {
  const pool = blenderPool(ws)
  const wrapper = await takeSlots(ws, 1, { pool, operation: 'render run' })
  const holder = withGpu(ws, 'gpu', { operation: 'render run', timed: true }, (gpuEnv) =>
    withSlots(ws, 1, { env: gpuEnv, pool, operation: 'engine run', waitMs: 60_000 }, () =>
      Promise.resolve('drew'),
    ),
  )
  await vi.waitFor(() => {
    expect(poolStatus(pool).waiting).toHaveLength(1)
  })
  return { wrapper, holder }
}

it('a GPU run inside a command holding an engine slot but not the GPU fails GPU_NOT_INHERITED rather than queue', async () => {
  vi.stubEnv('GODOT_DEV_SLOTS', '1')
  const s = session(fakeBlender(), AbortSignal.timeout(5000))
  const ws = checkout(s.cwd)
  const { wrapper, holder } = await slotHeldUnderGpuWait(ws)
  try {
    const request = runRequest({ kind: 'run', script: 'r.py', args: [], gpu: true }, s.cwd)
    const env = { ...s.env, ...wrapper.env }
    const started = performance.now()
    await expect(blenderRun({ ...s, env }, ws, request, runLog(ws, 'run'))).rejects.toMatchObject({
      code: 'GPU_NOT_INHERITED',
    })
    expect(performance.now() - started).toBeLessThan(2000)
    expect(poolStatus(gpuPool()).waiting).toHaveLength(0)
  } finally {
    wrapper.release()
    vi.unstubAllEnvs()
  }
  await expect(holder).resolves.toBe('drew')
})

describe('a detached job', () => {
  it('waits its turn for engine slots, whatever GODOT_DEV_SLOT_WAIT its caller had', async () => {
    const s = session(fakeBlender())
    const ws = checkout(s.cwd)
    const saved = { ...process.env }
    Object.assign(process.env, {
      BLENDER: s.env['BLENDER'],
      BLENDER_DEV_MEMORY_FLOOR_GB: '0',
      [slotWaitVariable]: '0',
    })
    const pool = blenderPool(ws)
    const holder = await takeSlots(ws, pool.size, { pool, operation: 'bake' })
    setTimeout(() => {
      holder.release()
    }, 500)
    try {
      const result = await runJob({ argv: ['run', 'make.py'], cwd: s.cwd }, join(s.cwd, 'marker'))
      expect(result.error).toBeNull()
    } finally {
      holder.release()
      process.env = saved
    }
  })
})

it("a run claims its memory cap of the machine's engine memory while Blender runs, and nothing after", async () => {
  const s = session(fakeBlender())
  const ws = checkout(s.cwd)
  process.env['GODOT_DEV_MEMORY_BUDGET_GB'] = '64'
  try {
    const request = runRequest({ kind: 'run', script: 'memory.py', args: [], gpu: false }, s.cwd)
    const report = await blenderRun(s, ws, request, runLog(ws, 'run'))
    const cap = blenderMemory(s.env)?.totalBytes
    expect(report.output).toContain(`"slots": ${String(cap)}`)
    expect(poolStatus(memoryPool()).held).toBe(0)
  } finally {
    delete process.env['GODOT_DEV_MEMORY_BUDGET_GB']
  }
})
