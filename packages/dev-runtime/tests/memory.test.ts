import { expect, it } from 'vitest'

import { memoryLimit, run } from '../src/index.ts'
import { checkout } from './fixtures.ts'

const names = { setting: 'BLENDER_DEV_MEMORY_GB', owner: 'blender-dev' }

/** A Bun script that holds `mb` more MB every 50 ms, up to `cap` MB, then sleeps. */
function grower(mb: number, cap: number): string[] {
  const script = `const held = []; for (let i = 0; i < ${cap / mb}; i++) { held.push(Buffer.alloc(${mb} * 2 ** 20, 1)); await Bun.sleep(50) } await Bun.sleep(10000)`
  return [process.execPath, '-e', script]
}

it('a limit of 0 GB is none, and a run of copies may hold their sum and claims it all', () => {
  expect(memoryLimit(0, 2, names)).toBeUndefined()
  expect(memoryLimit(2, 3, names)).toEqual({
    processBytes: 2 * 2 ** 30,
    totalBytes: 6 * 2 ** 30,
    claimBytes: 6 * 2 ** 30,
    ...names,
  })
})

it('a run expected to use less than its limit claims that a copy, and never more than its limit', () => {
  const light = memoryLimit(8, 3, { ...names, claimGB: 3 })
  expect(light?.claimBytes).toBe(9 * 2 ** 30)
  expect(light?.totalBytes).toBe(24 * 2 ** 30)
  const heavy = memoryLimit(8, 3, { ...names, claimGB: 10 })
  expect(heavy?.claimBytes).toBe(heavy?.totalBytes)
})

it('a runaway past its limit is stopped MEMORY_LIMIT, naming the setting that raises it', async () => {
  const { ws, close } = checkout()
  try {
    const memory = {
      processBytes: 256 * 2 ** 20,
      totalBytes: 256 * 2 ** 20,
      claimBytes: 256 * 2 ** 20,
      ...names,
    }
    const running = run(grower(50, 4000), { cwd: ws.root, memory, timeoutMs: 30_000 })
    await expect(running).rejects.toMatchObject({ code: 'MEMORY_LIMIT' })
    await expect(running).rejects.toThrow('(BLENDER_DEV_MEMORY_GB)')
  } finally {
    close()
  }
}, 40_000)

it("a run asked for its usage gives its peak memory, its biggest process's, and that it drew on no GPU", async () => {
  const { ws, close } = checkout()
  try {
    const memory = { processBytes: 2 ** 31, totalBytes: 2 ** 31, claimBytes: 2 ** 31, ...names }
    const script = 'const b = Buffer.alloc(200 * 2 ** 20, 1); await Bun.sleep(1200); b[0]'
    const result = await run([process.execPath, '-e', script], {
      cwd: ws.root,
      memory,
      usage: true,
      timeoutMs: 20_000,
    })
    expect(result.exitCode).toBe(0)
    expect(result.usage?.peakMemoryBytes).toBeGreaterThan(200 * 2 ** 20)
    expect(result.usage?.peakProcessBytes).toBeGreaterThan(200 * 2 ** 20)
    expect(result.usage).toMatchObject({
      peakProcessBytes: expect.any(Number) as number,
    })
    const usage = result.usage as { peakProcessBytes: number; peakMemoryBytes: number }
    expect(usage.peakProcessBytes).toBeLessThanOrEqual(usage.peakMemoryBytes)
    expect(result.usage?.gpuSeen).toBe(false)
  } finally {
    close()
  }
}, 30_000)
