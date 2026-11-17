import { ToolError } from '../core/context.ts'
import type { Context } from '../core/operations.ts'
import { runRender, type Plan, type ScenarioInput } from './scenario-plan.ts'
import { resolveRecipe } from './scenario-recipes.ts'

/**
 * Refuses a run of a scenario that exists to take shots when its shots would be lost: saved nowhere
 * (no --out, before or after --, nor --video), or never drawn (headless). A shot sweep can take
 * many minutes on the GPU, so it fails before any copy starts.
 */
export function refuseLostShots(
  input: ScenarioInput,
  plan: Pick<Plan, 'name' | 'recipe' | 'args'>,
): void {
  const { name } = plan
  if (!plan.args.includes('--out') && input.video === undefined)
    throw new ToolError(
      'OUT_REQUIRED',
      `${name} exists to take shots, and without --out (or --video) it saves nothing: give its shots a folder, as godot-dev scenario run ${name} --out .tmp/shots/${name}`,
    )
  if (runRender(input, plan) === 'headless')
    throw new ToolError(
      'SCENARIO_NEEDS_RENDER',
      `${name} exists to take shots, and a headless copy draws none: it needs --render gpu (or software).`,
    )
}

/**
 * Refuses --alone over registered scenarios whose recipes play with other copies, naming them:
 * their hosts would wait for peers that never start, and fail as if the game were broken.
 */
export function refuseAlone(ctx: Context, input: ScenarioInput, names: readonly string[]): void {
  if (input.alone !== true) return
  const crowded = names.filter((name) => {
    const recipe = resolveRecipe(ctx, name)
    return recipe.adHoc !== true && !recipe.alone
  })
  if (crowded.length > 0)
    throw new ToolError(
      'SCENARIO_NEEDS_COPIES',
      `--alone starts only the host, but ${crowded.join(', ')} play${crowded.length === 1 ? 's' : ''} with other copies: run ${crowded.length === 1 ? 'it' : 'them'} without --alone.`,
    )
}
