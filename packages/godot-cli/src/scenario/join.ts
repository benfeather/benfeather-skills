// How a scenario joins its run's others while they play: on engines free now, or not at all. The
// run keeps its checkout lease throughout, which its other plays read the tree under, so a join
// may wait for nothing: it holds what the holder of the engines it lacks may be waiting for.

import {
  admit,
  enclosingAdmission,
  ToolError,
  type Caller,
} from '@benfeather-skills/engine-runtime'

import { engineCaller, insideOf } from '../core/engine-admission.ts'
import { present } from '../core/narrow.ts'
import type { Context } from '../core/operations.ts'
import type { Joined } from './play-beside.ts'
import type { Needs, PlayTurn } from './play-needs.ts'
import type { Plan, ScenarioInput } from './plan.ts'
import type { PlayIn } from './play.ts'

/** What admission refuses with when a launch that may not wait finds too little free. */
const busyCodes = new Set(['RESOURCE_BUSY', 'LOW_MEMORY'])

/** The run's checkout lease as a join has it: held by the run, so never set down nor waited for. */
const keptLease: NonNullable<Caller['checkout']> = {
  setDown: () => {},
  takeBack: () => Promise.resolve(),
}

/**
 * Whether a play must have the run to itself: one that times frames, which any sibling would slow,
 * or one on the port the run names, which on macOS its siblings would share.
 * @param input - The run's options.
 * @param plan - The play's plan.
 * @returns Whether it does.
 */
const playsAlone = (input: ScenarioInput, plan: Plan): boolean =>
  plan.recipe.timed === true || input.port !== 0

/**
 * Whether the run is inside an engine's grant (a gate's), which covers every launch in it whatever
 * the others take, so its plays side by side would take more than was granted.
 * @param ctx - The operation's context.
 * @returns Whether it is.
 */
const insideGrant = (ctx: Context): boolean => enclosingAdmission(insideOf(ctx))?.engines === true

/**
 * Starts `play` on engines free now, holding them until it ends.
 * @param ctx - The operation's context.
 * @param turn - What the play needs.
 * @param play - The play, given the context its launches nest in; undefined should it find, once
 *   admitted, that it can't join after all.
 * @returns The play under way, or undefined when it did not start.
 */
async function joinNow<T>(
  ctx: Context,
  turn: PlayTurn,
  play: (now: Context) => Promise<T> | undefined,
): Promise<Joined<T> | undefined> {
  const { promise: begun, resolve: begin } = Promise.withResolvers<true>()
  const caller = engineCaller(ctx)
  const held = admit(
    ctx.ws,
    {
      operation: turn.operation,
      render: turn.render,
      engines: turn.engines,
      inside: {
        ...caller,
        waitMs: 0,
        ...(caller.checkout === undefined ? {} : { checkout: keptLease }),
      },
    },
    async (admission) => {
      const playing = play({ ...ctx, env: admission.env, admission })
      if (playing === undefined) return undefined
      begin(true)
      return { value: await playing }
    },
  )
  try {
    if ((await Promise.race([begun, held])) === undefined) return undefined
  } catch (error) {
    if (error instanceof ToolError && busyCodes.has(error.code)) return undefined
    throw error
  }
  const played = async () => present(await held, 'a joined play').value
  return { played: played() }
}

/** Whether a run's other plays may join the one whose turn it is, and what starts one that does. */
export interface Joining {
  /** A play's turn has begun: others may join it unless it plays alone, or `mayJoin` says not. */
  readonly began: (plan: Plan, mayJoin?: boolean) => void
  /**
   * Starts a play beside the others, on engines free now. `stands`, asked once it holds them, says
   * whether what the others play still stands; when it doesn't, nothing joins until the next turn.
   */
  readonly join: <T>(
    needs: () => Needs,
    play: PlayIn<T>,
    stands?: (now: Context) => boolean,
  ) => Promise<Joined<T> | undefined>
}

/**
 * How a run's plays join each other (Joining): never one that plays alone, nor any in a run inside
 * an engine's grant.
 * @param ctx - The operation's context.
 * @param input - The run's options.
 * @returns The joining.
 */
export function joining(ctx: Context, input: ScenarioInput): Joining {
  const inGrant = insideGrant(ctx)
  let isOpen = false
  return {
    began: (plan, mayJoin = true) => {
      isOpen = mayJoin && !inGrant && !playsAlone(input, plan)
    },
    join: (needs, play, stands = () => true) => {
      if (!isOpen) return Promise.resolve(undefined)
      const { plan, peaksGB, turn } = needs()
      if (playsAlone(input, plan)) return Promise.resolve(undefined)
      return joinNow(ctx, turn, (now) => {
        isOpen = stands(now)
        return isOpen ? play(now, { plan, peaksGB, moved: false, importCache: null }) : undefined
      })
    },
  }
}
