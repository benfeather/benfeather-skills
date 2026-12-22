import type { ProcessResult } from '@benfeather-skills/engine-runtime'

import { holderName, withTurn } from '../core/engine-admission.ts'
import { engineClaims } from '../core/engine-limits.ts'
import { checkedVersion, engine, type EngineOptions } from '../core/environment.ts'
import type { Context } from '../core/operations.ts'
import { displayArgs, type Render, runOnDisplay } from './display-process.ts'
import type { Display } from './display-server.ts'

/** Godot on `args`, drawn as the turn's render asks, in `options.env` (the turn's, added to). */
export type DrawEngine = (
  args: readonly string[],
  options: Omit<EngineOptions, 'env'> & {
    readonly env: Context['env']
  },
) => Promise<ProcessResult>

/**
 * How an engine turn's Godot draws: its render, the display server it asks for, and whether it
 * times frames.
 */
export type Drawing = Readonly<{
  render: Render
  /** X11 unless given; only a drawn render opens one. */
  display?: Display | undefined
  timed: boolean
}>

/**
 * Runs `action` in a turn for `drawing.render` (withTurn): holding the machine's GPU lease for gpu,
 * all of it when `timed`, and one engine's slot and memory claim, which the Godots it runs one at a
 * time take, the checkout lease set down while it waits for them; GPU_NOT_INHERITED where
 * waiting would hold what the GPU's holder may wait on. The action gets the context as the turn
 * left it, whose env holds the grant, and `draw`, which runs Godot headless or on a private display
 * started for it (displayArgs), its result's slotWaitMs counting the turn's wait. Whatever the
 * action reads from the tree (the import cache, a project snapshot), it reads after the wait, on
 * the tree it took back.
 * @param ctx - The operation's context.
 * @param drawing - The drawing.
 * @param action - The action.
 * @returns The t.
 */
export function withEngineTurn<T>(
  ctx: Context,
  drawing: Drawing,
  action: (turn: Context, draw: DrawEngine) => Promise<T>,
): Promise<T> {
  const { render, display, timed } = drawing
  const engines = engineClaims(ctx.ws, 1, { claim: render === 'headless' ? 'headless' : 'drawn' })
  const turn = { operation: holderName(ctx, 'engine run'), render, timed, engines }
  return withTurn(ctx, turn, (now, { waitedMs }) =>
    action(now, async (args, options) => {
      const version = await checkedVersion(now, options.env)
      const result = await runOnDisplay(
        { render, display, env: options.env, signal: ctx.signal, failPattern: options.failPattern },
        (drawn, failOn) =>
          engine(now, [...displayArgs(args, version, display), ...args], {
            ...options,
            env: { ...drawn },
            ...failOn,
          }),
      )
      return waitedMs > 0 ? { ...result, slotWaitMs: waitedMs + (result.slotWaitMs ?? 0) } : result
    }),
  )
}
