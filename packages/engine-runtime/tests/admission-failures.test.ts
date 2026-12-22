import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { until, waitLimitMs } from '@benfeather-skills/vitest-setup/waits'
import { afterEach, expect, it, vi } from 'vitest'

import type { Caller, CheckoutLease } from '../src/admission-types.ts'
import {
  admit,
  gib,
  gpuPool,
  memoryPool,
  poolStatus,
  repositoryPool,
  runAdmitted,
} from '../src/index.ts'
import { machineLimits } from '../src/machine-config.ts'
import { fakeMachine } from '../src/testing.ts'
import { caller, headless, hold, pools, rootRun, scratch } from './admission-support.ts'

afterEach(() => {
  vi.restoreAllMocks()
})

const held = (pool: Parameters<typeof poolStatus>[0]): number => poolStatus(pool).held

it("a GPU grant whose checkout lease can't be taken back is given back, and the failure thrown", async () => {
  const ws = scratch()
  const lease: CheckoutLease = {
    setDown: () => {},
    takeBack: () => Promise.reject(new Error('lease lost')),
  }
  const root = caller({ rest: { checkout: lease } })
  const drawn = { operation: 'scene shot', render: 'gpu', engines: [] } as const
  const refused = admit(ws, rootRun('extension op', [], root), (turn) =>
    admit(ws, { ...drawn, inside: turn }, () => Promise.resolve()),
  )
  await expect(refused).rejects.toThrow('lease lost')
  expect(held(gpuPool({ size: 2, source: 'test' }, pools()))).toBe(0)
})

it('a launch whose memory falls back under the floor as its grants are taken gives them back, LOW_MEMORY', async () => {
  const ws = scratch()
  const fake = fakeMachine({ pools: pools() })
  const readings = [0.5, 2, 0.5]
  const machine = {
    ...fake,
    memory: { ...fake.memory, available: () => (readings.shift() ?? 0.5) * gib },
  }
  const root: Caller = { ...caller({ rest: { waitMs: 60_000 } }), machine }
  const refused = admit(ws, rootRun('engine run', [headless()], root), () => Promise.resolve())
  await expect(refused).rejects.toMatchObject({ code: 'LOW_MEMORY' })
  expect(held(memoryPool(undefined, { root: pools(), limits: machineLimits(root.env) }))).toBe(0)
})

it("an admission whose record can't be written gives its grants back", async () => {
  const ws = scratch()
  mkdirSync(pools(), { recursive: true })
  writeFileSync(join(pools(), 'admissions'), '')
  const root = caller()
  await expect(
    admit(ws, rootRun('engine run', [headless()], root), () => Promise.resolve()),
  ).rejects.toThrow(/admissions/u)
  expect(held(repositoryPool(ws, { root: pools(), limits: machineLimits(root.env) }))).toBe(0)
})

it('a process started inside an admission that covers it whole keeps only the admission', async () => {
  const ws = scratch()
  const child = Bun.spawn(['sleep', '0.2'])
  const pid = await admit(ws, rootRun('engine run', [headless()], caller()), (outer) =>
    admit(
      ws,
      { operation: 'editor', engines: [headless()], inside: outer, holder: 'started' },
      () => Promise.resolve({ pid: child.pid }),
    ),
  )
  expect(pid).toEqual({ pid: child.pid })
  await child.exited
})

it('a run that waited for its slot, or holds less than it claimed, says so in its result', async () => {
  const ws = scratch()
  const root = caller({ env: { ENGINE_RUNTIME_SLOTS: '1' }, rest: { waitMs: waitLimitMs } })
  const first = hold(ws, rootRun('first', [headless()], root))
  await first.ready
  const second = admit(ws, rootRun('second', [headless()], root), (adm) =>
    runAdmitted(adm, ['true'], { cwd: ws.root }),
  )
  const pool = repositoryPool(ws, { root: pools(), limits: machineLimits(root.env) })
  await until(() => poolStatus(pool).waiting.length === 1)
  await first.release()
  const waited = await second
  expect(waited.slotWaitMs).toBeGreaterThan(0)
  const over = await admit(ws, rootRun('hog', [headless(10)], root), (adm) =>
    runAdmitted(adm, ['true'], { cwd: ws.root }),
  )
  expect(over.note).toEqual(expect.any(String))
})

it('a waiter whose deadline has passed by the time it fits gives up rather than take', async () => {
  const ws = scratch()
  const root = caller({ env: { ENGINE_RUNTIME_SLOTS: '1' }, rest: { waitMs: waitLimitMs } })
  const first = hold(ws, rootRun('first', [headless()], root))
  await first.ready
  const late = admit(ws, rootRun('late', [headless()], root), () => Promise.resolve())
  const pool = repositoryPool(ws, { root: pools(), limits: machineLimits(root.env) })
  await until(() => poolStatus(pool).waiting.length === 1)
  const now = performance.now()
  vi.spyOn(performance, 'now').mockReturnValue(now + 2 * waitLimitMs)
  await first.release()
  await expect(late).rejects.toMatchObject({ code: 'RESOURCE_BUSY' })
})
