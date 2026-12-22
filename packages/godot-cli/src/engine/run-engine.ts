import type { ProcessResult } from '@benfeather-skills/engine-runtime'

import { godotWords, type GodotArgs } from '../core/godot-args.ts'
import { type Context, jobOf } from '../core/operations.ts'
import type { Display } from './display-server.ts'
import { withEngineTurn } from './engine-turn.ts'
import { ensureImportCache, type ImportCacheReport } from './godot.ts'
import { displayPlan, throughRunner } from './run-plan.ts'
import { engineRunStop } from './run-verdict.ts'
import type { Render } from './visuals.ts'

/** An engine run's input, as runEngine needs it. */
export type EngineRunInput = Readonly<{
  godot: GodotArgs
  timeout: number
  allowErrors: boolean
  timed: boolean
  render?: Render | undefined
  display?: Display | undefined
}>

/**
 * Godot on the arguments, through the script runner, where displayPlan says (holding a slot of the
 * GPU lease for gpu, or all of it when `timed`), stopped at the first line engineRunStop names. The
 * import cache is refreshed in its turn, on the checkout Godot then runs on.
 * @param ctx - The operation's context.
 * @param input - The input.
 * @returns The process result, and the import it ran first, if any.
 */
export function runEngine(
  ctx: Context,
  input: EngineRunInput,
): Promise<{ result: ProcessResult; importCache: ImportCacheReport | null }> {
  const plan = displayPlan(input.godot, ctx.env, input.render, input.display)
  const drawing = { render: plan.render, display: input.display, timed: input.timed }
  return withEngineTurn(ctx, drawing, async (turn, draw) => {
    const importCache = await ensureImportCache(turn)
    const { godot, env } = throughRunner(plan.godot, turn.env)
    const result = await draw(godotWords(godot), {
      env,
      log: jobOf(ctx).log('engine'),
      timeoutMs: input.timeout * 1000,
      failPattern: engineRunStop(input.allowErrors),
      joinsNetwork: true,
    })
    return { result, importCache }
  })
}
