import type { ProcessOptions, ProcessResult } from 'dev-runtime'

import { engine } from '../core/environment.ts'
import { withGpuTurn } from '../core/gpu-turn.ts'
import type { Context } from '../core/operations.ts'
import { type Render, withDisplay } from './visuals.ts'

/**
 * Godot on the arguments, drawn as `render` asks: headless, or on a private display started for the
 * run, holding the machine's GPU lease for gpu (withGpuTurn, which fails GPU_NOT_INHERITED where
 * waiting for it would break the lock order). `options.env`, ctx.env when absent, is the
 * environment the lease and the display add to; the run stops on ctx.signal.
 */
export function engineOnDisplay(
  ctx: Context,
  render: Render,
  args: readonly string[],
  options: Readonly<Omit<ProcessOptions, 'cwd' | 'signal'>>,
): Promise<ProcessResult> {
  const env = options.env ?? ctx.env
  return withGpuTurn(ctx, render, { env, signal: ctx.signal }, (leased) =>
    withDisplay(render, leased, ctx.signal, (drawn) =>
      engine(ctx.ws, args, { ...options, env: { ...drawn }, signal: ctx.signal }),
    ),
  )
}
