import type { ProcessOptions, ProcessResult } from 'dev-runtime'

import { engine } from '../core/environment.ts'
import { withGpuTurn } from '../core/gpu-turn.ts'
import type { Context } from '../core/operations.ts'
import { type Render, withDisplay } from './visuals.ts'

/** Godot on `args`, drawn as the turn's render asks, in `options.env` (the turn's, added to). */
export type DrawEngine = (
  args: readonly string[],
  options: Readonly<Omit<ProcessOptions, 'cwd' | 'signal' | 'env'>> & {
    readonly env: Context['env']
  },
) => Promise<ProcessResult>

/**
 * Runs `action` in a turn for `render`: holding the machine's GPU lease for gpu (withGpuTurn, which
 * sets the checkout lease down while it waits and fails GPU_NOT_INHERITED where waiting would break
 * the lock order), all of it when `timed`. The action gets the context as the turn left it, whose
 * env holds the grant, and `draw`, which runs Godot headless or on a private display started for
 * it. Whatever the action reads from the tree (the import cache, a project snapshot), it reads
 * after the wait, on the tree it took back.
 */
export function withEngineTurn<T>(
  ctx: Context,
  render: Render,
  timed: boolean,
  action: (turn: Context, draw: DrawEngine) => Promise<T>,
): Promise<T> {
  return withGpuTurn(ctx, render, { env: ctx.env, signal: ctx.signal, timed }, (leased) =>
    action({ ...ctx, env: { ...leased } }, (args, options) =>
      withDisplay(render, options.env, ctx.signal, (drawn) =>
        engine(ctx.ws, args, { ...options, env: { ...drawn }, signal: ctx.signal }),
      ),
    ),
  )
}
