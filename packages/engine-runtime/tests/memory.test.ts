import { totalmem } from 'node:os'

import { waitLimitMs } from '@benfeather-skills/vitest-setup/waits'
import { expect, it } from 'vitest'

import {
  availableBytes,
  memoryLimit,
  memoryVerdict,
  run,
  type ProcessMemory,
} from '../src/index.ts'
import { memoryReadable } from '../src/testing.ts'
import { checkout } from './fixtures.ts'

// The tests that watch a real run skip where ps reads no memory (the Nix darwin sandbox)
const readable = memoryReadable()

const names = { setting: 'BLENDER_CLI_MEMORY_GB', owner: 'blender-cli' }

/**
 * A Bun script that holds `mb` more MB every 50 ms, up to `cap` MB, then sleeps.
 * @param mb - How much it grows each step, in MB.
 * @param cap - Where it stops, in MB.
 * @returns The command.
 */
function grower(mb: number, cap: number): string[] {
  const script = `const held = []; for (let i = 0; i < ${cap / mb}; i++) { held.push(Buffer.alloc(${mb} * 2 ** 20, 1)); await Bun.sleep(50) } await Bun.sleep(600_000)`
  return [process.execPath, '-e', script]
}

it("reads the machine's available memory in bytes, within its RAM", () => {
  const available = availableBytes()
  expect(available).toBeGreaterThan(0)
  expect(available).toBeLessThanOrEqual(totalmem())
})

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

it('a run whose processes draw differently claims each its own, each at most its limit', () => {
  // A drawn host at its whole limit, and three headless clients at 3 GB.
  const mixed = memoryLimit(8, 4, { ...names, claimGB: [8, 3, 3, 3] })
  expect(mixed?.claimBytes).toBe(17 * 2 ** 30)
  expect(memoryLimit(8, 2, { ...names, claimGB: [12, 0] })?.claimBytes).toBe(16 * 2 ** 30)
})

const gb = 2 ** 30
const copy = (pid: number, rssGB: number): ProcessMemory => ({
  pid,
  pgid: pid,
  rssBytes: rssGB * gb,
  command: ['godot', '--headless'],
})
const floor = {
  floorGB: 4,
  setting: 'engine.memoryFloorGB',
  advice: 'godot-cli doctor names them.',
}
// Three copies under 8 GB a copy, which claimed 3 GB a copy.
const claimed = { ...names, processBytes: 8 * gb, totalBytes: 24 * gb, claimBytes: 9 * gb, floor }

it('under the floor, a run past its claim is stopped LOW_MEMORY, retryable, naming its claim, use and the machine', () => {
  const grown = [copy(1, 3), copy(2, 4), copy(3, 3)]
  const error = memoryVerdict(grown, claimed, () => 1.5 * gb)
  expect(error).toMatchObject({
    code: 'LOW_MEMORY',
    retryable: true,
    details: { pid: 2, totalGB: 10, claimGB: 9, availableGB: 1.5, floorGB: 4 },
  })
  expect(error?.message).toContain(
    "held 10 GB resident, over the 9 GB it claimed of the machine's engine memory, while the machine had 1.5 GB available, under its floor of 4 GB (engine.memoryFloorGB)",
  )
})

it('a run at or under its claim, above the floor, or with no floor is never stopped for the machine', () => {
  let read = 0
  const low = () => {
    read += 1
    return gb
  }
  expect(memoryVerdict([copy(1, 3), copy(2, 3), copy(3, 3)], claimed, low)).toBeUndefined()
  // Within its claim, the machine's memory is not even read.
  expect(read).toBe(0)
  const grown = [copy(1, 3), copy(2, 4), copy(3, 3)]
  expect(memoryVerdict(grown, claimed, () => 4 * gb)).toBeUndefined()
  expect(memoryVerdict(grown, { ...claimed, floor: undefined }, low)).toBeUndefined()
  // Past its limit it fails MEMORY_LIMIT as before, whatever the machine holds.
  expect(memoryVerdict([copy(1, 9)], claimed, low)?.code).toBe('MEMORY_LIMIT')
})

it.skipIf(!readable)(
  'a runaway past its limit is stopped MEMORY_LIMIT, naming the setting that raises it',
  async () => {
    const { ws, close } = checkout()
    try {
      const memory = {
        processBytes: 256 * 2 ** 20,
        totalBytes: 256 * 2 ** 20,
        claimBytes: 256 * 2 ** 20,
        ...names,
      }
      const running = run(grower(50, 1000), { cwd: ws.root, memory, timeoutMs: waitLimitMs })
      await expect(running).rejects.toMatchObject({ code: 'MEMORY_LIMIT' })
      await expect(running).rejects.toThrow('(BLENDER_CLI_MEMORY_GB)')
    } finally {
      close()
    }
  },
)

it.skipIf(!readable)(
  "a run asked for its usage gives its peak memory, its biggest process's, and that it drew on no GPU",
  async () => {
    const { ws, close } = checkout()
    try {
      const memory = { processBytes: 2 ** 31, totalBytes: 2 ** 31, claimBytes: 2 ** 31, ...names }
      const script = 'const b = Buffer.alloc(200 * 2 ** 20, 1); await Bun.sleep(1200); b[0]'
      const result = await run([process.execPath, '-e', script], {
        cwd: ws.root,
        memory,
        usage: true,
        timeoutMs: waitLimitMs,
      })
      expect(result.exitCode).toBe(0)
      expect(result.usage?.peakMemoryBytes).toBeGreaterThan(200 * 2 ** 20)
      expect(result.usage?.peakProcessBytes).toBeGreaterThan(200 * 2 ** 20)
      expect(result.usage?.peakProcessBytes).toBeLessThanOrEqual(result.usage?.peakMemoryBytes ?? 0)
      expect(result.usage?.gpuSeen).toBe(false)
    } finally {
      close()
    }
  },
)
