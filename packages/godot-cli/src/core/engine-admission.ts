// godot-cli's side of admission (engine-runtime's admit): the caller a context admits as, what its
// launches admit inside, and a turn, an admission that holds the GPU, the checkout lease or an
// engine's grants for what runs in it.

import {
  admit,
  localMachine,
  type Admission,
  type Caller,
  type Engine,
  type Machine,
  type Render,
} from '@benfeather-skills/engine-runtime'

import { memoryFloor } from './engine-limits.ts'
import type { Context } from './operations.ts'

/** What a context's admissions read of it. */
export type AdmissionContext = Pick<
  Context,
  'ws' | 'env' | 'signal' | 'checkout' | 'admission' | 'job'
>

/**
 * The name a launch in `ctx` holds and waits under: its job's operation, else `fallback`.
 * @param ctx - The operation's context.
 * @param fallback - The fallback.
 * @returns The name a launch in `ctx` holds and waits under.
 */
export const holderName = (ctx: AdmissionContext, fallback: string): string =>
  ctx.job?.record.operation ?? fallback

/**
 * Godot-cli's caller for a context: its environment and signal, this machine (else `machine`),
 * its memory floor, and the checkout lease it holds itself (never one a parent handed
 * it, which it cannot set down). Its launches read the import cache under that lease, which their
 * admissions hand down to the godot-cli commands they start, and a GPU wait sets down. A lease
 * handed over makes it a caller that inherits one, refused once the parent's admission has ended.
 * @param ctx - The operation's context.
 * @param machine - The machine.
 * @returns Godot-cli's caller for a context.
 */
export function engineCaller(ctx: AdmissionContext, machine: Machine = localMachine()): Caller {
  const { checkout } = ctx
  return {
    env: ctx.env,
    signal: ctx.signal,
    machine,
    owner: 'godot-cli',
    floor: memoryFloor(ctx.ws),
    ...(checkout === undefined ? {} : checkout.handedOver ? { inheritsLease: true } : { checkout }),
  }
}

/**
 * What a launch in `ctx` admits inside: the admission it runs in, else its caller.
 * @param ctx - The operation's context.
 * @returns What a launch in `ctx` admits inside.
 */
export const insideOf = (ctx: AdmissionContext): Admission | Caller =>
  ctx.admission ?? engineCaller(ctx)

/**
 * `ctx` as a launch holding `held` sees it: its environment, and its admission to nest in.
 * @param ctx - The operation's context.
 * @param held - What is held.
 * @returns The c.
 */
const within = <C extends AdmissionContext>(ctx: C, held: Admission): C => ({
  ...ctx,
  env: held.env,
  admission: held,
})

/**
 * A turn: what it is named in waits, how it draws, whether it times frames, and the engines it
 * takes for the launches in it, if any.
 */
export type Turn = Readonly<{
  operation: string
  render?: Render | undefined
  timed?: boolean
  engines?: readonly Engine[]
}>

/**
 * Runs `action` in a turn: an admission holding the GPU when `turn.render` is gpu (all of it when
 * timed), `turn.engines`, the context's checkout lease set down while it waits for either and held
 * again before `action`, which so reads the checkout itself, and the checkout lease the context
 * holds, so the godot-cli commands it starts take it as handed over. The action gets the context as
 * the turn leaves it, whose launches nest in it, and the turn's admission.
 *
 * @param ctx - The operation's context.
 * @param turn - The turn.
 * @param action - The action.
 * @returns The t.
 * @throws ToolError as admit does: GPU_NOT_INHERITED, GPU_NOT_EXCLUSIVE, RESOURCE_BUSY and the
 *   rest.
 */
export function withTurn<C extends AdmissionContext, T>(
  ctx: C,
  turn: Turn,
  action: (now: C, held: Admission) => Promise<T>,
): Promise<T> {
  return admit(
    ctx.ws,
    {
      operation: turn.operation,
      render: turn.render,
      timed: turn.render === 'gpu' && turn.timed === true,
      engines: turn.engines ?? [],
      readsWhenAdmitted: true,
      inside: insideOf(ctx),
    },
    (held) => action(within(ctx, held), held),
  )
}
