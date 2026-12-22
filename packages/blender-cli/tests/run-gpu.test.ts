// A GPU run's lease: held while it runs, and never queued for from inside a run that would deadlock.
import { gpuPool, poolReport, poolStatus, type Workspace } from '@benfeather-skills/engine-runtime'
import { testLimitMs, until } from '@benfeather-skills/vitest-setup/waits'
import { expect, it, vi } from 'vitest'

import { checkout } from '../src/checkout.ts'
import { blenderRun, runLog, runRequest } from '../src/execute.ts'
import { blenderPool } from '../src/limits.ts'
import { fakeBlender, session } from './fake.ts'
import { hold, slotsEngine } from './held.ts'

it('a GPU run holds the GPU lease while it runs, and gives it back', async () => {
  const s = session(fakeBlender())
  const ws = checkout(s.cwd)
  const request = runRequest({ kind: 'run', script: 'r.py', args: [], gpu: true }, s.cwd)
  const report = await blenderRun(s, ws, request, runLog(ws, 'run'))
  expect(report).toMatchObject({ gpu: { lease: true } })
  expect(poolReport(ws, gpuPool()).held).toBe(0)
})

/**
 * The cycle a GPU run must not join: a software render run holds the pool's one slot, and the GPU's
 * holder, holding the whole GPU, waits for that slot. Gives the wrapper's admission and the holder,
 * which draws once the wrapper lets its slot go.
 * @param ws - The checkout the runs belong to.
 * @returns The wrapper's admission and the GPU's holder.
 */
async function slotHeldUnderGpuWait(ws: Workspace) {
  const wrapper = await hold(ws, { operation: 'render run', engines: [slotsEngine(1)] })
  const gpu = await hold(ws, { operation: 'render run', render: 'gpu', timed: true })
  const holder = hold(ws, { operation: 'engine run', engines: [slotsEngine(1)] }, gpu.held)
  await until(() => poolStatus(blenderPool(ws)).waiting.length === 1)
  return { wrapper, gpu, holder }
}

it('a GPU run inside a command holding an engine slot but not the GPU fails GPU_NOT_INHERITED rather than queue', async () => {
  vi.stubEnv('ENGINE_RUNTIME_SLOTS', '1')
  // A run that queued would outlive the test
  vi.stubEnv('ENGINE_RUNTIME_SLOT_WAIT', String(testLimitMs / 500))
  const s = session(fakeBlender())
  const ws = checkout(s.cwd)
  const { wrapper, gpu, holder } = await slotHeldUnderGpuWait(ws)
  try {
    const request = runRequest({ kind: 'run', script: 'r.py', args: [], gpu: true }, s.cwd)
    const env = { ...s.env, ...wrapper.held.env }
    await expect(blenderRun({ ...s, env }, ws, request, runLog(ws, 'run'))).rejects.toMatchObject({
      code: 'GPU_NOT_INHERITED',
    })
    expect(poolStatus(gpuPool()).waiting).toHaveLength(0)
  } finally {
    await wrapper.release()
    vi.unstubAllEnvs()
  }
  await (await holder).release()
  await gpu.release()
})
