// Every refusal code admission fails with, each brought about through admit: each names what to
// run instead, and a busy one who holds what it was refused.
import { readdirSync } from 'node:fs'
import { join } from 'node:path'

import { assert, expect, it } from 'vitest'
import { z } from 'zod'

import {
  admit,
  poolDirectory,
  ToolError,
  type Caller,
  type Run,
  type Workspace,
} from '../src/index.ts'
import type { RefusalCode } from '../src/refusal.ts'
import {
  aJob,
  caller,
  headless,
  parked,
  pools,
  scratch,
  type CallRun,
} from './admission-support.ts'

/**
 * A run of `engines` headless engines inside `inside`.
 * @param inside - The caller or admission it runs inside.
 * @param engines - How many headless engines.
 * @returns The run.
 */
const engineRun = (inside: Run['inside'], engines = 1): CallRun => ({
  operation: 'test',
  engines: Array.from({ length: engines }, () => headless()),
  inside,
})

const gpu = (inside: Run['inside'], timed = false): CallRun => ({
  ...engineRun(inside, 0),
  operation: timed ? 'frame timing' : 'scene shot',
  render: 'gpu',
  timed,
})

/**
 * How many holders `ws`'s engine slot pool has.
 * @param ws - The checkout.
 * @returns How many slots are held.
 */
const holding = (ws: Workspace): number =>
  readdirSync(join(poolDirectory(ws, pools()), 'holders')).length

/**
 * Runs `refused` while `holder` holds a run of `engines` of the pool, parked until it settles.
 * @param ws - The checkout.
 * @param holder - The holder's caller and its engines.
 * @param refused - The launch to refuse.
 * @returns What it failed with.
 */
async function whileHeld(
  ws: Workspace,
  holder: Readonly<{ root: Caller; engines: number }>,
  refused: () => Promise<unknown>,
): Promise<unknown> {
  const other = parked()
  const held = admit(
    ws,
    { ...engineRun(holder.root, holder.engines), operation: 'bake' },
    () => other.wait,
  )
  await expect.poll(() => holding(ws)).toBe(1)
  try {
    return await refused()
  } finally {
    other.free()
    await held
  }
}

/**
 * What `refuse` fails with; undefined when it succeeds.
 * @param refuse - The launch to refuse.
 * @returns What it failed with.
 */
async function failureOf(refuse: () => Promise<unknown>): Promise<unknown> {
  try {
    await refuse()
    return undefined
  } catch (error) {
    return error
  }
}

/** Each code, whether it is busy (names a holder), and a refusal of it through admit. */
const cases = {
  RESOURCE_BUSY: {
    busy: true,
    refuse: () => {
      const ws = scratch()
      const root = caller({ env: { ENGINE_RUNTIME_SLOTS: '1' } })
      return whileHeld(ws, { root, engines: 1 }, () =>
        admit(ws, engineRun(root), () => Promise.resolve()),
      )
    },
  },
  BUDGET_CONFLICT: {
    busy: true,
    refuse: () => {
      const ws = scratch()
      const root = caller()
      const other = caller({ env: { ENGINE_RUNTIME_MEMORY_BUDGET_GB: '16' } })
      return whileHeld(ws, { root, engines: 1 }, () =>
        admit(ws, engineRun(other), () => Promise.resolve()),
      )
    },
  },
  GPU_NOT_INHERITED: {
    busy: true,
    refuse: () => {
      const ws = scratch()
      return admit(ws, engineRun(caller()), (held) => admit(ws, gpu(held), () => Promise.resolve()))
    },
  },
  GPU_NOT_EXCLUSIVE: {
    busy: true,
    refuse: () => {
      const ws = scratch()
      return admit(ws, gpu(caller()), (held) => admit(ws, gpu(held, true), () => Promise.resolve()))
    },
  },
  LOW_MEMORY: {
    busy: false,
    refuse: () => {
      const ws = scratch()
      const root = caller({ env: aJob(ws).env, machine: { availableGB: [0.5] } })
      return admit(ws, engineRun(root), () => Promise.resolve())
    },
  },
  MEMORY_FLOOR_UNREACHABLE: {
    busy: false,
    refuse: () => {
      const root = caller({
        rest: { floor: { floorGB: 64, setting: 'engine.memoryFloorGB', advice: '' } },
      })
      return admit(scratch(), engineRun(root), () => Promise.resolve())
    },
  },
  INVALID_ARGUMENT: {
    busy: false,
    refuse: () =>
      admit(scratch(), engineRun(caller({ rest: { inheritsLease: true } })), () =>
        Promise.resolve(),
      ),
  },
} satisfies Record<RefusalCode, Readonly<{ busy: boolean; refuse: () => Promise<unknown> }>>

/** The details every refusal carries: what it refused, who holds what it waits for, and what to do. */
const refusalDetails = z.object({
  refused: z.string(),
  heldBy: z.array(z.unknown()),
  instead: z.string(),
})

it.for(Object.entries(cases))(
  '%s names what to run instead, and when busy who holds it',
  async ([code, { busy, refuse }]) => {
    const error = await failureOf(refuse)
    assert(error instanceof ToolError)
    const refusal = {
      code: error.code,
      message: error.message,
      details: refusalDetails.parse(error.details),
    }
    expect(refusal.code).toBe(code)
    expect(refusal.details.refused).not.toBe('')
    expect(refusal.details.instead).not.toBe('')
    expect(refusal.message).toContain(refusal.details.instead)
    expect(refusal.details.heldBy.length).toBeGreaterThanOrEqual(Number(busy))
  },
)
