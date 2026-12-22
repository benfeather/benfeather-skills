import { freshLoad } from '@benfeather-skills/vitest-setup/fresh-load'
import { beforeEach, expect, it, vi } from 'vitest'

import type { GpuCard } from '../src/gpu-card.ts'

// nvidia-smi is the boundary: the card this machine reports.
const card = vi.hoisted(() => ({ reported: { memoryBytes: undefined } as GpuCard }))
vi.mock('../src/gpu-card.ts', () => ({ probeCardSync: () => card.reported }))

/**
 * gpu-pool.ts as a new process loads it, its card not yet probed.
 * @returns The module.
 */
const fresh = () => freshLoad(() => import('../src/gpu-pool.ts'))

beforeEach(() => {
  card.reported = { memoryBytes: undefined }
})

it('a driver that no longer matches its library is named, with the reboot that fixes it', async () => {
  card.reported = {
    memoryBytes: undefined,
    driverMismatch: 'Failed to initialize NVML: Driver/library version mismatch\n',
  }
  const { gpuDriverProblem } = await fresh()
  expect(gpuDriverProblem()).toBe(
    'Failed to initialize NVML: Driver/library version mismatch. Reboot to load the matching NVIDIA driver.',
  )
})

it('a card that reads has no driver problem, and sizes the lease from its memory, probed once', async () => {
  card.reported = { memoryBytes: 16 * 2 ** 30 }
  const { gpuDriverProblem, gpuSize } = await fresh()
  expect(gpuDriverProblem()).toBeUndefined()
  card.reported = { memoryBytes: undefined }
  expect(gpuSize({}).size).toBe(2)
  expect(gpuSize({}).source).toMatch(/16 GB/u)
})
