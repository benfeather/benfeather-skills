// What the admission suites share: a root caller on a fake machine whose pools are the test's own,
// engine declarations, a job, and a promise a parked launch waits on.

import { afterEach } from 'vitest'

import {
  Job,
  jobVariable,
  type Caller,
  type Engine,
  type Run,
  type Workspace,
} from '../src/index.ts'
import { gib } from '../src/memory.ts'
import { fakeMachine, type FakeMachineOptions } from '../src/testing.ts'
import { checkout } from './fixtures.ts'

const closing: (() => void)[] = []
afterEach(() => {
  for (const close of closing.splice(0)) close()
})

/** The test's own pools folder (tests/pools.ts makes one a test). */
export const pools = (): string => process.env['GODOT_DEV_SLOTS_DIR'] ?? ''

/** A scratch checkout, removed after the test. */
export function scratch(): Workspace {
  const made = checkout()
  closing.push(made.close)
  return made.ws
}

/**
 * The floor every caller here sets: 1 GB, under the fake machine's figures unless a test lowers
 * them.
 */
const floor = { floorGB: 1, setting: 'engine.memoryFloorGB', advice: 'See doctor.' }

/**
 * A root caller on a fake machine: two engine slots, a GPU lease of two and an 8 GB memory budget
 * unless `env` sets others, and no wait unless `rest` gives one.
 */
export function caller(
  options: Readonly<{
    env?: Readonly<Record<string, string>>
    rest?: Partial<Omit<Caller, 'env' | 'machine'>>
    machine?: Omit<FakeMachineOptions, 'pools'>
  }> = {},
): Caller {
  return {
    env: {
      GODOT_DEV_SLOTS: '2',
      GODOT_DEV_GPU_SLOTS: '2',
      GODOT_DEV_MEMORY_BUDGET_GB: '8',
      ...options.env,
    },
    machine: fakeMachine({ pools: pools(), ...options.machine }),
    owner: 'test',
    floor,
    waitMs: 0,
    ...options.rest,
  }
}

/** A headless engine claiming `gb` of engine memory, its limit the same. */
export const headless = (gb = 1): Engine => ({
  render: 'headless',
  memory: { claimBytes: gb * gib, limitBytes: gb * gib, setting: 'engine.memoryGB' },
})

/** A job in a fresh checkout, finished after the test, and the environment its launches see. */
export function aJob(ws: Workspace): { job: Job; env: Record<string, string> } {
  const job = new Job(ws, 'test', {})
  closing.push(() => {
    job.finish('passed', null)
  })
  return { job, env: { [jobVariable]: job.directory } }
}

/** A promise a parked launch waits on, standing in for another process's run. */
export function parked(): { wait: Promise<void>; free: () => void } {
  const { promise, resolve } = Promise.withResolvers<void>()
  return { wait: promise, free: resolve }
}

/** A run whose grants are held for its launch's call, as admit's call overload takes it. */
export type CallRun = Run & Readonly<{ holder?: 'call' }>
