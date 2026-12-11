// Admissions a test holds through engine-runtime's admit, standing in for another run: a render run
// holding the GPU, a wrapper holding engine slots, an exclusive operation's turn holding the
// checkout lease. Their pools are the test's own (pools.ts), never the machine's.

import {
  admit,
  type Admission,
  type Caller,
  type Engine,
  type Run,
  type Workspace,
  ownEnv,
} from '@benfeather-skills/engine-runtime'
import {
  fakeMachine,
  heldLaunch,
  type FakeMachineOptions,
} from '@benfeather-skills/engine-runtime/testing'

import { claim } from '../../src/core/claim.ts'
import { engineCaller, withTurn, type AdmissionContext } from '../../src/core/engine-admission.ts'
import { engineClaims } from '../../src/core/engine-limits.ts'

/**
 * The test's own pools folder (pools.ts points ENGINE_RUNTIME_STATE_DIR at one a test).
 * @returns The test's own pools folder.
 */
export const testPools = (): string => ownEnv()['ENGINE_RUNTIME_STATE_DIR'] ?? ''

/**
 * A root context in `ws`: the process's environment and a signal nothing aborts.
 * @param ws - The checkout.
 * @param extra - The extra.
 * @returns A root context in `ws`.
 */
export const rootContext = (
  ws: Workspace,
  extra: Partial<AdmissionContext> = {},
): AdmissionContext => ({
  ws,
  env: ownEnv(),
  signal: new AbortController().signal,
  ...extra,
})

/**
 * Godot-cli's caller for `ctx` on a fake machine whose pools are the test's own.
 * @param ctx - The operation's context.
 * @param machine - The machine.
 * @returns Godot-cli's caller for `ctx` on a fake machine whose pools are the test's own.
 */
export const fakeCaller = (
  ctx: AdmissionContext,
  machine: Omit<FakeMachineOptions, 'pools'> = {},
): Caller => engineCaller(ctx, fakeMachine({ pools: testPools(), ...machine }))

/**
 * One headless engine as godot-cli claims it in `ws`.
 * @param ws - The checkout.
 * @returns One headless engine as godot-cli claims it in `ws`.
 */
export const headlessEngine = (ws: Workspace): Engine[] =>
  engineClaims(ws, 1, { claim: 'headless' })

/** What an admission held for a test declares: its run but where it sits, which defaults to root. */
export type HeldRun = Partial<Omit<Run, 'holder'>> & Readonly<{ operation: string }>

/** An admission held until `release`, as another run holds it. */
export type Held = Readonly<{ held: Admission; release: () => Promise<void> }>

/**
 * Holds what `start` admits until `release`; resolves once granted, or fails as it does.
 * @param start - The start.
 * @returns The held.
 */
async function heldUntilRelease(start: Parameters<typeof heldLaunch>[0]): Promise<Held> {
  const launch = heldLaunch(start)
  return { held: await launch.ready, release: launch.release }
}

/**
 * Holds an admission of `run` in `ws` until `release`: by default a root run of no engines on the
 * local machine (the test's pools), reading no import, that waits its turn.
 * @param ws - The checkout.
 * @param run - The run.
 * @returns The held.
 */
export const holdAdmission = (ws: Workspace, run: HeldRun): Promise<Held> =>
  heldUntilRelease((hold) =>
    admit(
      ws,
      {
        engines: [],
        inside: engineCaller(rootContext(ws)),
        ...run,
      },
      hold,
    ),
  )

/**
 * Holds the whole GPU lease from a render run in `ws`, as `render run --mode gpu` does.
 * @param ws - The checkout.
 * @returns The held.
 */
export const holdGpu = (ws: Workspace): Promise<Held> =>
  holdAdmission(ws, { operation: 'render run', render: 'gpu', timed: true })

/**
 * Holds the checkout lease at `directory` (`ws`'s) in an exclusive operation's turn, as an
 * extension operation does: a godot-cli command started in `held.env` takes the lease as handed
 * over.
 * @param ws - The checkout.
 * @param directory - The directory.
 * @param operation - The operation.
 * @returns The held.
 */
export async function holdTurn(
  ws: Workspace,
  directory: string,
  operation = 'hive census',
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

/**
 * An engine taking `slots` engine slots and next to no memory, so only the slot pool binds.
 * @param slots - The slots.
 * @returns An engine taking `slots` engine slots and next to no memory, so only the slot pool
 *   binds.
 */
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
 * @param ws - The checkout.
 * @param slots - The slots.
 * @param operation - The operation.
 * @param env - The environment it runs under.
 * @returns The held.
 */
export const holdSlots = (
  ws: Workspace,
  slots: number,
  operation = 'test',
  env: Readonly<Record<string, string | undefined>> = ownEnv(),
): Promise<Held> =>
  holdAdmission(ws, {
    operation,
    engines: slotsEngine(slots),
    inside: engineCaller(rootContext(ws, { env })),
  })
