// What the admission suites share: a root caller on a fake machine whose pools are the test's own,
// engine declarations, a job, and a promise a parked launch waits on.

import { afterEach } from 'vitest'

import type { HeldLaunch } from '../src/held-launch.ts'
import {
  admit,
  Job,
  jobVariable,
  type Admission,
  type Caller,
  type Engine,
  type Run,
  type Workspace,
} from '../src/index.ts'
import { gib } from '../src/memory.ts'
import { ownEnv } from '../src/own-env.ts'
import { fakeMachine, heldLaunch, type FakeMachineOptions } from '../src/testing.ts'
import { checkout } from './fixtures.ts'

const closing: (() => void)[] = []
afterEach(() => {
  for (const close of closing.splice(0)) close()
})

/**
 * The test's own pools folder (tests/pools.ts makes one a test).
 * @returns The folder.
 */
export const pools = (): string => ownEnv()['ENGINE_RUNTIME_STATE_DIR'] ?? ''

/**
 * A scratch checkout, removed after the test.
 * @returns The checkout.
 */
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
 * @param options - The caller's environment, the rest of its fields and the fake machine's figures.
 * @returns The caller.
 */
export function caller(
  options: Readonly<{
    env?: Readonly<Record<string, string | undefined>>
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

/**
 * A headless engine claiming `gb` of engine memory, its limit the same.
 * @param gb - The engine's claim and limit, in GB.
 * @returns The engine.
 */
export const headless = (gb = 1): Engine => ({
  render: 'headless',
  memory: { claimBytes: gb * gib, limitBytes: gb * gib, setting: 'engine.memoryGB' },
})

/**
 * A job in a fresh checkout, finished after the test, and the environment its launches see.
 * @param ws - The checkout.
 * @returns The job and its environment.
 */
export function aJob(ws: Workspace): { job: Job; env: Record<string, string> } {
  const job = new Job(ws, 'test', {})
  closing.push(() => {
    job.finish('passed', null)
  })
  return { job, env: { [jobVariable]: job.directory } }
}

/**
 * A promise a parked launch waits on, standing in for another process's run.
 * @returns The promise and what resolves it.
 */
export function parked(): { wait: Promise<void>; free: () => void } {
  const { promise, resolve } = Promise.withResolvers<void>()
  return { wait: promise, free: resolve }
}

/** A run whose grants are held for its launch's call, as admit's call overload takes it. */
export type CallRun = Run & Readonly<{ holder?: 'call' }>

/** An admission another run holds: whether it is granted yet, its grant, and its release. */
export type Holding = HeldLaunch

/**
 * Admits `run` in `ws` and holds it, as another process's running engine does, until released.
 * @param ws - The checkout.
 * @param run - The run.
 * @returns The holding.
 */
export const hold = (ws: Workspace, run: CallRun): Holding =>
  heldLaunch((launch) => admit(ws, run, launch))

/**
 * A root run of `engines` for `operation` in `inside`, waiting its turn.
 * @param operation - The run's operation.
 * @param engines - Its engines.
 * @param inside - The caller or admission it runs inside.
 * @returns The run.
 */
export const rootRun = (
  operation: string,
  engines: readonly Engine[],
  inside: Admission | Caller,
): CallRun => ({ operation, engines, inside })

/**
 * A root caller of `ws`'s pool of 2, as godot-dev's engine.slots sizes it.
 * @returns The caller.
 */
const slotsCaller = (): Caller => ({
  ...caller(),
  env: { GODOT_DEV_GPU_SLOTS: '2', GODOT_DEV_MEMORY_BUDGET_GB: '8' },
  slots: { slots: 2, source: 'engine.slots' },
})

/**
 * One headless engine run in `ws` held until released, once granted.
 * @param ws - The checkout.
 * @param operation - The run's operation.
 * @returns The holding, granted.
 */
export async function engineHeld(ws: Workspace, operation = 'test'): Promise<Holding> {
  const holding = hold(ws, rootRun(operation, [headless()], slotsCaller()))
  await holding.ready
  return holding
}
