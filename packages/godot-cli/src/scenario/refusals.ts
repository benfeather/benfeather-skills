import { ToolError } from '@benfeather-skills/engine-runtime'

import { config, type ProjectConfig } from '../core/config.ts'
import { localPath } from '../core/context.ts'
import { present } from '../core/narrow.ts'
import type { Context } from '../core/operations.ts'
import { copyRoles, runRender, type Plan, type ScenarioInput } from './plan.ts'
import { resolveRecipe } from './recipes.ts'
import { videoOutput } from './video.ts'

/**
 * Refuses a headless run of a scenario that exists to take shots, unless --no-shots asks for one:
 * it would draw none; and --no-shots with --out, which asks for both. A shot sweep can take many
 * minutes on the GPU, so it fails before any copy starts.
 * @param input - The input.
 * @param plan - The plan.
 */
export function refuseLostShots(
  input: ScenarioInput,
  plan: Pick<Plan, 'name' | 'recipe' | 'shots'>,
): void {
  if (input.noShots === true && plan.shots !== undefined)
    throw new ToolError(
      'SCENARIO_NO_SHOTS_OUT',
      `--no-shots saves no shots, but --out names a folder for ${plan.name}'s: give one or the other.`,
    )
  if (input.noShots !== true && runRender(input, plan) === 'headless')
    throw new ToolError(
      'SCENARIO_NEEDS_RENDER',
      `${plan.name} exists to take shots (its recipe sets shots: true), and a headless copy draws none: it needs --render gpu (or software). For a run that needs no pixels, give --no-shots: it plays headless and saves no shots.`,
    )
}

/**
 * Refuses --out for a check scenario (a registered recipe marked neither shots nor sweep) that
 * won't draw on the GPU: headless it draws no shots, and drawn in software for --out it runs out of
 * memory.
 * @param input - The input.
 * @param plan - The plan.
 */
export function refuseCheckOut(
  input: ScenarioInput,
  plan: Pick<Plan, 'name' | 'recipe' | 'shots' | 'unregistered'>,
): void {
  const { name, recipe } = plan
  const check = plan.unregistered !== true && recipe.shots !== true && recipe.sweep !== true
  if (!check || plan.shots === undefined) return
  const render = runRender(input, plan)
  if (render === 'gpu') return
  const why =
    render === 'headless'
      ? 'a headless copy draws none'
      : 'drawing it in software (llvmpipe) for --out runs out of memory (MEMORY_LIMIT)'
  throw new ToolError(
    'OUT_ON_CHECK',
    `${name} is a check scenario (its recipe sets neither shots: true nor sweep: true), which takes no shots unless drawn, and ${why}. To keep its shots, give --render gpu with --out, record it with --video, or mark its recipe shots: true or sweep: true; else run it without --out.`,
  )
}

/**
 * Refuses --alone over registered scenarios whose recipes play with other copies, naming them:
 * their hosts would wait for peers that never start, and fail as if the game were broken.
 * @param ctx - The operation's context.
 * @param input - The input.
 * @param names - The names.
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
 * @param ctx - The operation's context.
 * @returns The profile's scenario network, its runner a file in the checkout.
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
 * @param ctx - The operation's context.
 * @param input - The input.
 * @param plans - The plans.
 */
export function refuseVideo(ctx: Context, input: ScenarioInput, plans: readonly Plan[]): void {
  if (input.video === undefined) return
  if (plans.length * input.repeat > 1)
    throw new ToolError(
      'VIDEO_ONE_RUN',
      '--video records one run: give one scenario, without --repeat, or record each in turn.',
    )
  const plan = present(plans[0], 'a scenario to record')
  videoOutput(ctx, { video: input.video, overwrite: input.overwrite }, plan.name)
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
