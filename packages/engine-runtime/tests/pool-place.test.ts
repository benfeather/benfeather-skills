import { mkdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

import { afterEach, expect, it, vi } from 'vitest'

import { gpuSize } from '../src/gpu-pool.ts'
import { gib, memoryPool, poolDirectory, poolsRoot, poolSize } from '../src/index.ts'
import { configFile, machineLimits } from '../src/machine-config.ts'
import { checkout } from './fixtures.ts'

afterEach(() => {
  vi.unstubAllEnvs()
})

it("the pools live in ENGINE_RUNTIME_STATE_DIR, else the user's state folder, never the cache", () => {
  vi.stubEnv('ENGINE_RUNTIME_STATE_DIR', '/pools')
  expect(poolsRoot()).toBe('/pools')
  vi.stubEnv('ENGINE_RUNTIME_STATE_DIR', '')
  vi.stubEnv('XDG_CACHE_HOME', '/cache')
  vi.stubEnv('XDG_STATE_HOME', '/state')
  expect(poolsRoot()).toBe('/state/engine-runtime')
  vi.stubEnv('XDG_STATE_HOME', '')
  expect(poolsRoot()).toBe(join(homedir(), '.local', 'state', 'engine-runtime'))
})

it("a repository's pool lies in this process's pools folder, sized by its own environment", () => {
  vi.stubEnv('ENGINE_RUNTIME_STATE_DIR', '/pools')
  vi.stubEnv('ENGINE_RUNTIME_SLOTS', '3')
  const { ws, close } = checkout()
  try {
    expect(poolDirectory(ws).startsWith('/pools/')).toBe(true)
  } finally {
    close()
  }
  expect(poolSize()).toEqual({ size: 3, source: 'ENGINE_RUNTIME_SLOTS' })
})

it("an empty memory budget is the machine's own, and a claim names its limit", () => {
  const place = { root: '/pools', limits: machineLimits({ ENGINE_RUNTIME_MEMORY_BUDGET_GB: '' }) }
  const pool = memoryPool(2 * gib, place)
  expect(pool.source).not.toMatch(/ENGINE_RUNTIME_MEMORY_BUDGET_GB/u)
  expect(pool.wanted(gib)).toMatch(/\(its claim; its limit is 2 GB\)$/u)
})

it("the machine's config file sizes every pool, and its variables override it", () => {
  vi.stubEnv('ENGINE_RUNTIME_GPU_SLOTS', '')
  const file = configFile()
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, JSON.stringify({ slots: 5, gpuSlots: 3, memoryBudgetGB: 0 }))
  expect(poolSize()).toEqual({ size: 5, source: `slots in ${file}` })
  expect(gpuSize().size).toBe(3)
  expect(memoryPool()).toMatchObject({ size: 0, budget: { off: true } })
  vi.stubEnv('ENGINE_RUNTIME_SLOTS', '7')
  vi.stubEnv('ENGINE_RUNTIME_MEMORY_BUDGET_GB', '12')
  expect(poolSize().size).toBe(7)
  expect(gpuSize().size).toBe(3)
  expect(memoryPool().size).toBe(12 * gib)
})
