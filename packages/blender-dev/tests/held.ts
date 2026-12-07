// Admissions a test holds through engine-runtime's admit, standing in for another run: a render run
// holding the GPU, a bake holding engine slots. Their pools are the test's own (pools.ts).

import {
  admit,
  poolReport,
  poolsRoot,
  type Admission,
  type Engine,
  type Machine,
  type Run,
  type Workspace,
} from '@benfeather-skills/engine-runtime'
import {
  fakeMachine,
  heldLaunch,
  type FakeMachineOptions,
} from '@benfeather-skills/engine-runtime/testing'

import { blenderCaller, blenderPool } from '../src/limits.ts'

/** A fake machine whose pools are the test's own. */
export const testMachine = (options: Omit<FakeMachineOptions, 'pools'> = {}): Machine =>
  fakeMachine({ pools: poolsRoot(), ...options })

/** The repository's engine slot pool, its holders and how many slots they hold, as doctor says. */
export const slotsHeld = (ws: Workspace): { held: number; holders: readonly object[] } =>
  poolReport(ws, blenderPool(ws)) as { held: number; holders: readonly object[] }

/** An admission held until `release`, as another run holds it. */
export type Held = Readonly<{ held: Admission; release: () => Promise<void> }>

/** What a held admission declares: a root run of no engines unless it says. */
export type HeldRun = Partial<Omit<Run, 'holder' | 'inside'>> & Readonly<{ operation: string }>

/**
 * Holds `run` in `ws` until `release`, admitted as blender-dev admits, nested in `inside` when
 * given. Resolves once granted; settles with the admission's refusal should it be refused.
 */
export async function hold(ws: Workspace, run: HeldRun, inside?: Admission): Promise<Held> {
  const declared = {
    engines: [],
    ...run,
    inside: inside ?? blenderCaller(ws, { env: process.env, machine: testMachine() }),
  } as const
  const launch = heldLaunch((held) => admit(ws, declared, held))
  return { held: await launch.ready, release: launch.release }
}

/** Holds every slot of the repository's engine pool for `operation` until released. */
export const holdPool = (ws: Workspace, operation: string): Promise<Held> =>
  hold(ws, { operation, engines: [slotsEngine(blenderPool(ws).size)] })

/** One headless engine taking `count` engine slots, claiming `bytes` of engine memory. */
export const slotsEngine = (count: number, bytes = 1): Engine => ({
  render: 'headless' as const,
  slots: count,
  memory: { claimBytes: bytes, limitBytes: undefined, setting: 'test' },
})
