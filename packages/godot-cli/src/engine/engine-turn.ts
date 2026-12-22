import type { ProcessResult } from '@benfeather-skills/engine-runtime'

import { holderName, withTurn } from '../core/engine-admission.ts'
import { engine, type EngineOptions } from '../core/environment.ts'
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
 * all of it when `timed`, the checkout lease set down while it waits; GPU_NOT_INHERITED where
 * waiting would hold what the GPU's holder may wait on. The action gets the context as the turn
 * left it, whose env holds the grant, and `draw`, which runs Godot headless or on a private display
 * started for it (displayArgs). Whatever the action reads from the tree (the import
 * cache, a project snapshot), it reads after the wait, on the tree it took back.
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
  const turn = { operation: holderName(ctx, 'engine run'), render, timed }
  return withTurn(ctx, turn, (now) =>
    action(now, (args, options) =>
      runOnDisplay(
        { render, display, env: options.env, signal: ctx.signal, failPattern: options.failPattern },
        (drawn, failOn) =>
          engine(now, [...displayArgs(args, display), ...args], {
            ...options,
            env: { ...drawn },
            ...failOn,
          }),
      ),
    ),
  )
}
