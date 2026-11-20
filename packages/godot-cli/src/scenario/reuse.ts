// Which scenarios of a run already passed on this tree with the same options, so a rerun (merge's
// smoke suite after the agent's own) plays only the rest.

import { cleanEnv } from 'dev-runtime'

import type { Context } from '../core/operations.ts'
import { earlierPass, keepPass, passKey, type EarlierPass, type PassKey } from '../verify/passes.ts'
import type { ScenarioRun } from './iteration.ts'
import type { Plan, ScenarioInput } from './plan.ts'
import { passedRun } from './report.ts'

/** Whether git ignores a path: a draft in .tmp/ lies outside the tree a pass is keyed on. */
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
 */
function reusable(ctx: Context, input: ScenarioInput, plan: Plan): boolean {
  return (
    input.repeat === 1 &&
    input.out === undefined &&
    input.video === undefined &&
    !plan.args.includes('--out') &&
    plan.recipe.shots !== true &&
    !ignored(ctx, plan.recipe.script)
  )
}

/**
 * What a scenario's pass depends on beside the tree: its recipe as overridden, args and engine
 * options.
 */
const scenarioOptions = (input: ScenarioInput, plan: Plan) => ({
  name: plan.name,
  recipe: plan.recipe,
  args: plan.args,
  render: input.render ?? null,
  timeout: input.timeout ?? null,
  godotArgs: input.godotArgs,
})

/** The run's scenarios split by scenarioReuse, its result. */
export interface ScenarioReuse {
  readonly reused: ReadonlyMap<string, ScenarioRun>
  readonly play: readonly Plan[]
  /** Keeps the played runs' passes; when the tree may have changed meanwhile, only if it didn't. */
  readonly keep: (runs: readonly ScenarioRun[], treeMayHaveChanged?: boolean) => void
}

/**
 * The run's scenarios split into those an earlier pass on this tree covers (their runs, marked with
 * its job) and those still to play, with `keep` to record the passes of the played ones.
 */
export function scenarioReuse(
  ctx: Context,
  input: ScenarioInput,
  plans: readonly Plan[],
): ScenarioReuse {
  const keys = new Map<string, PassKey>()
  const reused = new Map<string, ScenarioRun>()
  const kept = plans.filter((plan) => reusable(ctx, input, plan))
  // Only a run with a scenario to reuse hashes the tree.
  const base = kept.length === 0 ? undefined : passKey(ctx, 'scenario run', null)
  for (const plan of kept) {
    if (base === undefined) break
    const key = { ...base, options: scenarioOptions(input, plan) }
    keys.set(plan.name, key)
    const earlier: EarlierPass | undefined = input.fresh ? undefined : earlierPass(ctx.ws, [key])
    if (earlier?.data !== undefined)
      reused.set(plan.name, { ...(earlier.data as ScenarioRun), reused: earlier.job })
  }
  return {
    reused,
    play: plans.filter((plan) => !reused.has(plan.name)),
    keep: (runs, treeMayHaveChanged = false) => {
      const moved = () => passKey(ctx, 'scenario run', null)?.tree !== base?.tree
      if (treeMayHaveChanged && base !== undefined && moved()) return
      for (const run of runs) {
        const key = keys.get(run.name)
        if (key !== undefined && run.ok && !reused.has(run.name)) keepPass(ctx, key, passedRun(run))
      }
    },
  }
}
