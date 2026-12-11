// What a scenario run plans: the scenarios it names, paced, with the refusals a plan can meet.
import type { Context } from '../core/operations.ts'
import { refuseOwnFlagsAfterDash } from './forwarded-flags.ts'
import { stepFps, type Pacing } from './pacing.ts'
import { scenarioPlan, runRender, type Plan, type ScenarioInput } from './plan.ts'
import {
  refuseAlone,
  refuseCheckOut,
  refuseLostShots,
  refuseVideo,
  scenarioNetwork,
} from './refusals.ts'
import { scopeShotFolder, shotFolderStems } from './shot-folder.ts'

/**
 * The plan with the step its copies take under `pacing` (pacing.ts), if they step.
 * @param plan - The plan.
 * @param input - The input.
 * @param pacing - The pacing.
 * @returns The plan with the step its copies take under `pacing`.
 */
function pacedPlan(plan: Plan, input: ScenarioInput, pacing: Pacing | undefined): Plan {
  const fps = stepFps(pacing, plan.recipe, runRender(input, plan), input.godotArgs)
  return fps === undefined ? plan : { ...plan, stepFps: fps }
}

/**
 * The scenarios `input` names (a suite's each), planned on the checkout's tree as it is now, with
 * the network they share and their shot folder stems; a plan the run can't keep is refused.
 * @param ctx - The operation's context.
 * @param input - The input.
 * @param started - The started.
 * @returns The scenarios `input` names.
 */
export function planScenarios(
  ctx: Context,
  input: ScenarioInput,
  started: number,
): Readonly<{
  network: ReturnType<typeof scenarioNetwork>
  plans: Plan[]
  stems: ReturnType<typeof shotFolderStems>
}> {
  const network = scenarioNetwork(ctx)
  // Names given as one argument (job start "scenario run" -- "a b") are each a name.
  const given = input.names.flatMap((name) => name.split(/\s+/u).filter(Boolean))
  const names = [...new Set(given.flatMap((name) => network.suites[name] ?? [name]))]
  refuseOwnFlagsAfterDash({ ...network, names: given, forward: input.forward })
  refuseAlone(ctx, input, names)
  const plans = names.map((name) =>
    pacedPlan(scenarioPlan(ctx, input, network, { name, started }), input, network.pacing),
  )
  for (const plan of plans)
    if (plan.recipe.shots === true) refuseLostShots(input, plan)
    else refuseCheckOut(input, plan)
  refuseVideo(ctx, input, plans)
  return { network, plans, stems: shotFolderStems(input, names) }
}

/**
 * The plans of the scenarios `input` names, for --plan: each with its shot folder.
 * @param ctx - The operation's context.
 * @param input - The input.
 * @returns The plans of the scenarios `input` names, for.
 */
export function scenarioPlans(ctx: Context, input: ScenarioInput): unknown[] {
  const { plans, stems } = planScenarios(ctx, input, Date.now())
  return plans.map((plan) => scopeShotFolder(plan, stems.get(plan.name), 0))
}

/**
 * How a turn plans scenario `name` again on the tree it finds (turns.ts), paced as the run began.
 * @param input - The input.
 * @param started - The started.
 * @param pacing - The pacing.
 * @returns How a turn plans scenario `name` again on the tree it finds.
 */
export function replanner(
  input: ScenarioInput,
  started: number,
  pacing: Pacing | undefined,
): (now: Context, name: string) => Plan {
  // The run's start checked its shot folder, which its own shots fill from then on.
  const again = { ...input, overwrite: true }
  return (now, name) =>
    pacedPlan(scenarioPlan(now, again, scenarioNetwork(now), { name, started }), again, pacing)
}
