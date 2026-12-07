import { homedir } from 'node:os'
import { join } from 'node:path'

import { afterEach, expect, it, vi } from 'vitest'

import { gib, memoryPool, poolDirectory, poolsRoot, poolSize } from '../src/index.ts'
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
  vi.stubEnv('GODOT_DEV_SLOTS', '3')
  const { ws, close } = checkout()
  try {
    expect(poolDirectory(ws).startsWith('/pools/')).toBe(true)
  } finally {
    close()
  }
  expect(poolSize()).toEqual({ size: 3, source: 'GODOT_DEV_SLOTS' })
})

it("an empty memory budget is the machine's own, and a claim names its limit", () => {
  const place = { root: '/pools', env: { GODOT_DEV_MEMORY_BUDGET_GB: '' } }
  const pool = memoryPool(2 * gib, place)
  expect(pool.source).not.toMatch(/GODOT_DEV_MEMORY_BUDGET_GB/u)
  expect(pool.wanted(gib)).toMatch(/\(its claim; its limit is 2 GB\)$/u)
})
