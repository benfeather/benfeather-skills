import { ToolError } from 'dev-runtime'

import { config, type ProjectConfig } from '../core/config.ts'
import { localPath, writablePath } from '../core/context.ts'
import type { Context } from '../core/operations.ts'
import { copyRoles, runRender, type Plan, type ScenarioInput } from './scenario-plan.ts'
import { resolveRecipe } from './scenario-recipes.ts'

/**
 * Refuses a headless run of a scenario that exists to take shots: it would draw none. A shot sweep
 * can take many minutes on the GPU, so it fails before any copy starts.
 */
export function refuseLostShots(
  input: ScenarioInput,
  plan: Pick<Plan, 'name' | 'recipe' | 'args'>,
): void {
  if (runRender(input, plan) === 'headless')
    throw new ToolError(
      'SCENARIO_NEEDS_RENDER',
      `${plan.name} exists to take shots (its recipe sets shots: true), and a headless copy draws none: it needs --render gpu (or software).`,
    )
}

/**
 * Refuses --out, before or after --, for a check scenario (a registered recipe marked neither shots
 * nor sweep): it saves no shots, and drawing it for --out renders in software, which runs out of
 * memory.
 */
export function refuseCheckOut(
  plan: Pick<Plan, 'name' | 'recipe' | 'args' | 'unregistered'>,
): void {
  const { name, recipe } = plan
  const check = plan.unregistered !== true && recipe.shots !== true && recipe.sweep !== true
  if (check && plan.args.includes('--out'))
    throw new ToolError(
      'OUT_ON_CHECK',
      `${name} is a check scenario (its recipe sets neither shots: true nor sweep: true), which takes no shots: --out would draw it in software (llvmpipe), which runs out of memory (MEMORY_LIMIT). Run it headless without --out; to keep its frames, record it with --video, or mark its recipe shots: true or sweep: true.`,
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
      `--alone starts only the host, but ${crowded.join(', ')} play${crowded.length === 1 ? 's' : ''} with other copies (${crowded.length === 1 ? 'its recipe sets' : 'their recipes set'} alone: false), so the host would wait for peers that never start: run ${crowded.length === 1 ? 'it' : 'them'} without --alone.`,
    )
}

/**
 * The profile's scenario network, its runner a file in the checkout; FEATURE_NOT_CONFIGURED without
 * one.
 */
export function scenarioNetwork(ctx: Context): NonNullable<ProjectConfig['scenarios']> {
  const network = config(ctx.ws).scenarios
  if (!network)
    throw new ToolError(
      'FEATURE_NOT_CONFIGURED',
      'Configure scenarios.manifest and scenarios.runner for this project.',
    )
  localPath(ctx.ws, network.runner, true)
  return network
}

/**
 * Refuses a recording that can't be played as asked: to a path it can't write, of more than one run
 * (each would write one file), of a copy the run doesn't start, or of a copy that draws nothing.
 */
export function refuseVideo(ctx: Context, input: ScenarioInput, plans: readonly Plan[]): void {
  if (input.video === undefined) return
  writablePath(ctx.ws, input.video)
  if (plans.length * input.repeat > 1)
    throw new ToolError(
      'VIDEO_ONE_RUN',
      '--video records one run: give one scenario, without --repeat, or record each in turn.',
    )
  const [plan] = plans
  if (plan === undefined) throw new ToolError('INTERNAL_ERROR', 'There is no scenario to record.')
  const copy = input.videoCopy ?? 'host'
  const roles = copyRoles(plan.recipe)
  if (!roles.includes(copy))
    throw new ToolError(
      'VIDEO_NO_COPY',
      `${plan.name} starts no ${copy} copy to record: its copies are ${roles.join(', ')}.`,
    )
  const headlessClient = plan.recipe.headlessClients === true && copy !== 'host'
  if (runRender(input, plan) === 'headless' || headlessClient)
    throw new ToolError(
      'VIDEO_NEEDS_RENDER',
      `A headless copy draws nothing to record: give ${plan.name}'s ${copy} --render gpu (or software)${copy === 'host' ? '' : ', without headlessClients'}.`,
    )
}
