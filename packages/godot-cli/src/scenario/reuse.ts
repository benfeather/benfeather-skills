// Which scenarios of a run already passed on this tree with the same options, so a rerun (merge's
// smoke suite after the agent's own) plays only the rest.

import { cleanEnv } from '@benfeather-skills/engine-runtime'
import { z } from 'zod'

import type { Context } from '../core/operations.ts'
import { earlierPass, keepPass, passKey, type EarlierPass } from '../verify/passes.ts'
import type { ScenarioRun } from './iteration.ts'
import type { Plan, ScenarioInput } from './plan.ts'
import { passedRun } from './report.ts'

/**
 * Whether git ignores a path: a draft in .tmp/ lies outside the tree a pass is keyed on.
 * @param ctx - The operation's context.
 * @param path - The path.
 * @returns Whether git ignores a path.
 */
function ignored(ctx: Context, path: string): boolean {
  const proc = Bun.spawnSync(['git', 'check-ignore', '-q', path], {
    cwd: ctx.ws.root,
    env: cleanEnv(),
  })
  return proc.exitCode === 0
}

/**
 * Whether a scenario's pass may be reused: one run of it (a stress run's repeats are the point), no
 * shots or video to take, and a driver the tree holds.
 * @param ctx - The operation's context.
 * @param input - The input.
 * @param plan - The plan.
 * @returns Whether a scenario's pass may be reused.
 */
function reusable(ctx: Context, input: ScenarioInput, plan: Plan): boolean {
  return (
    input.repeat === 1 &&
    input.video === undefined &&
    plan.shots === undefined &&
    plan.recipe.shots !== true &&
    !ignored(ctx, plan.recipe.script)
  )
}

/**
 * What a scenario's pass depends on beside the tree: its recipe as overridden, args and engine
 * options.
 * @param input - The input.
 * @param plan - The plan.
 * @returns What a scenario's pass depends on beside the tree.
 */
const scenarioOptions = (input: ScenarioInput, plan: Plan) => ({
  name: plan.name,
  recipe: plan.recipe,
  args: plan.args,
  seed: plan.seed ?? null,
  render: input.render ?? null,
  timeout: input.timeout ?? null,
  godotArgs: input.godotArgs,
})

/**
 * What a run whose checkout lease was set down between its plays played on (turns.ts): the one tree
 * every play saw, while it is still the checkout's (else undefined), and each scenario's plan as
 * planned on it.
 */
export interface PlayedOn {
  readonly tree: string | undefined
  readonly plans: ReadonlyMap<string, Plan>
}

/** The run's scenarios split by scenarioReuse, its result. */
export interface ScenarioReuse {
  readonly reused: ReadonlyMap<string, ScenarioRun>
  readonly play: readonly Plan[]
  /**
   * Keeps the played runs' passes: on the tree they were keyed on, or given `playedOn`, on the one
   * tree they played, and none when they played more than one.
   */
  readonly keep: (runs: readonly ScenarioRun[], playedOn?: PlayedOn) => void
}

// A run a pass kept, as this checkout's own scenario run recorded it.
const keptRun = z.custom<ScenarioRun>(
  (value) =>
    z.looseObject({ name: z.string(), iteration: z.number(), ok: z.boolean() }).safeParse(value)
      .success,
)

/**
 * The run's scenarios split into those an earlier pass on this tree covers (their runs, marked with
 * its job) and those still to play, with `keep` to record the passes of the played ones.
 * @param ctx - The operation's context.
 * @param input - The input.
 * @param plans - The plans.
 * @returns The run's scenarios split into those an earlier pass on this tree covers.
 */
export function scenarioReuse(
  ctx: Context,
  input: ScenarioInput,
  plans: readonly Plan[],
): ScenarioReuse {
  const keyed = new Map<string, Plan>()
  const reused = new Map<string, ScenarioRun>()
  const kept = plans.filter((plan) => reusable(ctx, input, plan))
  // Only a run with a scenario to reuse hashes the tree.
  const base = kept.length === 0 ? undefined : passKey(ctx, 'scenario run', null)
  for (const plan of kept) {
    if (base === undefined) break
    const key = { ...base, options: scenarioOptions(input, plan) }
    keyed.set(plan.name, plan)
    const earlier: EarlierPass | undefined = input.fresh ? undefined : earlierPass(ctx.ws, [key])
    if (earlier?.data !== undefined)
      reused.set(plan.name, { ...keptRun.parse(earlier.data), reused: earlier.job })
  }
  /**
   * The plan a played run's pass is kept under, if it passed and its pass may be kept.
   * @param run - The run.
   * @param playedOn - The played on.
   * @returns The plan a played run's pass is kept under, if it passed and its pass may be kept.
   */
  const keptPlan = (run: ScenarioRun, playedOn: PlayedOn | undefined): Plan | undefined => {
    const planned = keyed.get(run.name)
    if (!run.ok || planned === undefined || reused.has(run.name)) return undefined
    const plan = playedOn?.plans.get(run.name) ?? planned
    // A plan made again on a moved tree may no longer be one whose pass is kept.
    return playedOn === undefined || reusable(ctx, input, plan) ? plan : undefined
  }
  return {
    reused,
    play: plans.filter((plan) => !reused.has(plan.name)),
    keep: (runs, playedOn) => {
      const tree = playedOn === undefined ? base?.tree : playedOn.tree
      if (base === undefined || tree === undefined) return
      for (const run of runs) {
        const plan = keptPlan(run, playedOn)
        if (plan !== undefined)
          keepPass(ctx, { ...base, tree, options: scenarioOptions(input, plan) }, passedRun(run))
      }
    },
  }
}
