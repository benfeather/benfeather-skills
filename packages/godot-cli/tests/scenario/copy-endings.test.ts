// How a scenario's copies end: by a seed it gives, a copy that can't start, a failed copy's grace
// running out, and the run cancelled.
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { ownEnv } from '@benfeather-skills/engine-runtime'
import { afterEach, expect, it, vi } from 'vitest'

import { z } from '../../src/core/operations.ts'
import { scenarioWorker } from '../../src/scenario/copies.ts'
import { removeWork, work } from '../support/scenario-work.ts'

afterEach(() => {
  vi.useRealTimers()
  removeWork()
})

const played = z.object({
  error: z.string().optional(),
  copies: z.array(
    z.object({
      role: z.string(),
      ok: z.boolean(),
      stopped: z.string().optional(),
      error: z.string().optional(),
    }),
  ),
})

it('a run given a seed passes it to every copy', async () => {
  const w = { ...work('echo "Scenario: 1 checks, 0 failures"', { alone: true }), seed: 7 }
  await scenarioWorker(w, ownEnv(), new AbortController().signal)
  expect(readFileSync(join(w.directory, 'host.log'), 'utf8')).toContain('--seed 7')
})

it("a copy that can't start fails with why, and the others it stopped say so", async () => {
  const w = { ...work('echo Hosting; sleep 600', {}), executable: '/no/such/godot' }
  const { copies } = played.parse(
    await scenarioWorker(w, { ...ownEnv(), GODOT: undefined }, new AbortController().signal),
  )
  expect(copies.every((copy) => !copy.ok)).toBe(true)
  expect(copies.some((copy) => copy.error !== undefined)).toBe(true)
})

it("a failed host's grace runs out at the copies' budget, stopping the client", async () => {
  // Date stands still, so the grace's timer ends the client and not its own deadline, which is as long
  vi.useFakeTimers({ toFake: ['Date'] })
  const script = 'echo Hosting\nif [ "$ROLE" = host ]; then exit 3; fi\nsleep 600'
  const w = { ...work(script, {}), timeout: 1 }
  const { copies } = played.parse(await scenarioWorker(w, ownEnv(), new AbortController().signal))
  expect(copies.find((copy) => copy.role === 'client')).toMatchObject({
    ok: false,
    stopped: 'stopped after host failed',
  })
})

it('a run cancelled before or while it plays stops its copies', async () => {
  const before = new AbortController()
  before.abort()
  const w = work('echo Hosting; sleep 600', {})
  const early = played.parse(await scenarioWorker(w, ownEnv(), before.signal))
  expect(early.copies.every((copy) => !copy.ok)).toBe(true)
  const during = new AbortController()
  setTimeout(() => {
    during.abort()
  }, 300)
  const late = played.parse(
    await scenarioWorker(work('echo Hosting; sleep 600', {}), ownEnv(), during.signal),
  )
  expect(late.copies.every((copy) => !copy.ok)).toBe(true)
})

/**
 * An environment whose GPU has a stand-in driver, on a stand-in Xvfb that gives its own process id
 * as its display.
 * @returns The environment, and what removes its files.
 */
function gpuStandIn(): { env: Record<string, string | undefined>; close: () => void } {
  const bin = mkdtempSync(join(tmpdir(), 'gpu-displays-'))
  writeFileSync(join(bin, 'Xvfb'), '#!/bin/sh\necho $$\nexec sleep 600\n')
  chmodSync(join(bin, 'Xvfb'), 0o755)
  writeFileSync(join(bin, 'gpu.json'), '{}')
  const path = `${bin}:${ownEnv()['PATH'] ?? ''}`
  return {
    env: { ...ownEnv(), PATH: path, GODOT_CLI_VULKAN_GPU: join(bin, 'gpu.json') },
    close: () => {
      rmSync(bin, { recursive: true, force: true })
    },
  }
}

it('the first copy whose GPU falls back to software fails, and stops the others', async () => {
  const { env, close } = gpuStandIn()
  // Both copies play before either falls back, however slowly the host started.
  const script =
    'echo Hosting\nuntil [ -s client.log ]; do sleep 0.05; done\necho "Vulkan 1.3 - Forward+ - Using Device: llvmpipe"\nsleep 600'
  try {
    const w = { ...work(script, {}), render: 'gpu' as const }
    const { copies } = played.parse(await scenarioWorker(w, env, new AbortController().signal))
    // The first to fall back fails; the other, stopped by it, says so.
    expect(copies.filter((copy) => copy.error !== undefined)).toHaveLength(1)
    expect(copies.filter((copy) => copy.stopped !== undefined)).toHaveLength(1)
  } finally {
    close()
  }
})

it('a copy that falls back to software once another has failed is one the other stopped', async () => {
  const fallback = 'echo "Vulkan 1.3 - Forward+ - Using Device: llvmpipe"'
  const script = `echo Hosting
if [ "$ROLE" = host ]; then until [ -s client.log ]; do sleep 0.05; done; ${fallback}; sleep 600; fi
trap '${fallback}; exit' TERM
echo waiting
sleep 600 & wait`
  const { env, close } = gpuStandIn()
  try {
    const w = { ...work(script, {}), render: 'gpu' as const }
    const { copies } = played.parse(await scenarioWorker(w, env, new AbortController().signal))
    expect(copies.find((copy) => copy.role === 'host')?.error).toMatch(/requested GPU/u)
    expect(copies.find((copy) => copy.role === 'client')).toMatchObject({
      ok: false,
      stopped: 'stopped after host failed',
    })
  } finally {
    close()
  }
})

it("a copy whose script fails to compile fails with the engine's parse error, kept in its log", async () => {
  const w = work("echo 'SCRIPT ERROR: Parse Error: fixture'; exit 1", {})
  const result = await scenarioWorker(w, ownEnv(), new AbortController().signal)
  expect(result.copies[0]?.ok).toBe(false)
  expect(result.copies[0]?.errors?.[0]).toContain('Parse Error')
  expect(result.error).toBeDefined()
  expect(readFileSync(join(w.directory, 'host.log'), 'utf8')).toContain('fixture')
})
