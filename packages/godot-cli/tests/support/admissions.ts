// Admissions a test holds through dev-runtime's admit, standing in for another run: a render run
// holding the GPU, a wrapper holding engine slots, an exclusive operation's turn holding the
// checkout lease. Their pools are the test's own (pools.ts), never the machine's.

import {
  admit,
  type Admission,
  type Caller,
  type Engine,
  type Run,
  type Workspace,
} from 'dev-runtime'
import { fakeMachine, type FakeMachineOptions } from 'dev-runtime/testing'

import { claim } from '../../src/core/claim.ts'
import { engineCaller, withTurn, type AdmissionContext } from '../../src/core/engine-admission.ts'
import { engineClaims } from '../../src/core/engine-limits.ts'

/** The test's own pools folder (pools.ts points GODOT_DEV_SLOTS_DIR at one a test). */
export const testPools = (): string => process.env['GODOT_DEV_SLOTS_DIR'] ?? ''

/** A root context in `ws`: the process's environment and a signal nothing aborts. */
export const rootContext = (
  ws: Workspace,
  extra: Partial<AdmissionContext> = {},
): AdmissionContext => ({
  ws,
  env: process.env,
  signal: new AbortController().signal,
  ...extra,
})

/** Godot-dev's caller for `ctx` on a fake machine whose pools are the test's own. */
export const fakeCaller = (
  ctx: AdmissionContext,
  machine: Omit<FakeMachineOptions, 'pools'> = {},
): Caller => engineCaller(ctx, fakeMachine({ pools: testPools(), ...machine }))

/** One headless engine as godot-dev claims it in `ws`. */
export const headlessEngine = (ws: Workspace): Engine[] =>
  engineClaims(ws, 1, { claim: 'headless' })

/** What an admission held for a test declares: its run but where it sits, which defaults to root. */
export type HeldRun = Partial<Omit<Run, 'holder'>> & Readonly<{ operation: string }>

/** An admission held until `release`, as another run holds it. */
export type Held = Readonly<{ held: Admission; release: () => Promise<void> }>

/**
 * Holds what `start` admits until `release`: `start` runs the admission, handing `hold` its grant,
 * whose promise ends at release. Resolves once granted, or fails as the admission does.
 */
async function heldUntilRelease(
  start: (hold: (held: Admission) => Promise<void>) => Promise<unknown>,
): Promise<Held> {
  const granted = Promise.withResolvers<Admission>()
  const done = Promise.withResolvers<void>()
  const running = start(async (held) => {
    granted.resolve(held)
    await done.promise
  })
  void (async () => {
    try {
      await running
    } catch (error) {
      granted.reject(error)
    }
  })()
  const held = await granted.promise
  return {
    held,
    release: async () => {
      done.resolve()
      await running
    },
  }
}

/**
 * Holds an admission of `run` in `ws` until `release`: by default a root run of no engines on the
 * local machine (the test's pools), reading no import, that waits its turn.
 */
export const holdAdmission = (ws: Workspace, run: HeldRun): Promise<Held> =>
  heldUntilRelease((hold) =>
    admit(
      ws,
      {
        engines: [],
        readsImport: false,
        queue: 'wait',
        inside: engineCaller(rootContext(ws)),
        ...run,
      },
      hold,
    ),
  )

/** Holds the whole GPU lease from a render run in `ws`, as `render run --mode gpu` does. */
export const holdGpu = (ws: Workspace): Promise<Held> =>
  holdAdmission(ws, { operation: 'render run', render: 'gpu', timed: true })

/**
 * Holds the checkout lease at `directory` (`ws`'s) in an exclusive operation's turn, as image
 * compare-builds does: a godot-dev command started in `held.env` takes the lease as handed over.
 */
export async function holdTurn(
  ws: Workspace,
  directory: string,
  operation = 'image compare-builds',
): Promise<Held> {
  const lease = await claim(directory, operation)
  const turn = await heldUntilRelease((hold) =>
    withTurn(rootContext(ws, { checkout: lease }), { operation }, (_now, held) => hold(held)),
  )
  return {
    held: turn.held,
    release: async () => {
      await turn.release()
      lease.release()
    },
  }
}

/** An engine taking `slots` engine slots and next to no memory, so only the slot pool binds. */
export const slotsEngine = (slots: number): Engine[] => [
  {
    render: 'headless',
    memory: { claimBytes: 1, limitBytes: undefined, setting: 'the test' },
    slots,
  },
]

/**
 * Holds `slots` engine slots in `ws` as `operation`, a root caller in `env` (inside the admission
 * it names, if any), as another run would.
 */
export const holdSlots = (
  ws: Workspace,
  slots: number,
  operation = 'test',
  env: Readonly<Record<string, string | undefined>> = process.env,
): Promise<Held> =>
  holdAdmission(ws, {
    operation,
    engines: slotsEngine(slots),
    inside: engineCaller(rootContext(ws, { env })),
  })
