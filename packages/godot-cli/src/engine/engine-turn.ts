import type { ProcessOptions, ProcessResult } from 'dev-runtime'

import { holderName, withTurn } from '../core/engine-admission.ts'
import { engine } from '../core/environment.ts'
import type { Context } from '../core/operations.ts'
import { type Render, runOnDisplay } from './display-process.ts'

/** Godot on `args`, drawn as the turn's render asks, in `options.env` (the turn's, added to). */
export type DrawEngine = (
  args: readonly string[],
  options: Readonly<Omit<ProcessOptions, 'cwd' | 'signal' | 'env' | 'memory'>> & {
    readonly env: Context['env']
  },
) => Promise<ProcessResult>

/**
 * Runs `action` in a turn for `render` (withTurn): holding the machine's GPU lease for gpu, all of
 * it when `timed`, the checkout lease set down while it waits; GPU_NOT_INHERITED where waiting
 * would hold what the GPU's holder may wait on. The action gets the context as the turn left it,
 * whose env holds the grant, and `draw`, which runs Godot headless or on a private display started
 * for it. Whatever the action reads from the tree (the import cache, a project snapshot), it reads
 * after the wait, on the tree it took back.
 */
export function withEngineTurn<T>(
  ctx: Context,
  render: Render,
  timed: boolean,
  action: (turn: Context, draw: DrawEngine) => Promise<T>,
): Promise<T> {
  const turn = { operation: holderName(ctx, 'engine run'), render, timed }
  return withTurn(ctx, turn, (now) =>
    action(now, (args, options) =>
      runOnDisplay(
        { render, env: options.env, signal: ctx.signal, failPattern: options.failPattern },
        (drawn, failPattern) =>
          engine(now, args, {
            ...options,
            env: { ...drawn },
            ...(failPattern ? { failPattern } : {}),
          }),
      ),
    ),
  )
}
