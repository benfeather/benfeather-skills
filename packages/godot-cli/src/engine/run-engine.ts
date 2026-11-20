import type { ProcessResult } from 'dev-runtime'

import { engine } from '../core/environment.ts'
import { withGpuTurn } from '../core/gpu-turn.ts'
import { type Context, jobOf } from '../core/operations.ts'
import { displayPlan, throughRunner } from './run-plan.ts'
import { engineRunStop } from './run-verdict.ts'
import { type Render, withDisplay } from './visuals.ts'

/** An engine run's input, as runEngine needs it. */
export type EngineRunInput = Readonly<{
  forward: readonly string[]
  timeout: number
  allowErrors: boolean
  render?: Render | undefined
}>

/**
 * Godot on the arguments, through the script runner, where displayPlan says (holding the GPU lease
 * for gpu), stopped at the first line engineRunStop names.
 */
export function runEngine(ctx: Context, input: EngineRunInput): Promise<ProcessResult> {
  const plan = displayPlan(input.forward, ctx.env, input.render)
  const { forward, env } = throughRunner(plan.forward, ctx.env)
  return withGpuTurn(ctx, plan.render, { env, signal: ctx.signal }, (leased) =>
    withDisplay(plan.render, leased, ctx.signal, (drawn) =>
      engine(ctx.ws, forward, {
        env: { ...drawn },
        signal: ctx.signal,
        log: jobOf(ctx).log('engine'),
        timeoutMs: input.timeout * 1000,
        failPattern: engineRunStop(input.allowErrors),
      }),
    ),
  )
}
