import { ToolError } from '@benfeather-skills/engine-runtime'
import { z } from 'zod'

import { changeSet } from '../change/change-set.ts'
import { changeSourceOf, refuseNamedWith } from '../change/flags.ts'
import { reachOf, readBefore, type Reach } from '../change/reach.ts'
import { nothingReason } from '../change/select.ts'
import { define, type Context } from '../core/operations.ts'
import {
  affectedScenarios,
  apartIn,
  byName,
  covering,
  scenarioLoads,
  type Affected,
} from './affected-scenarios.ts'
import { playCosts, recipeCost } from './play-times.ts'
import { checksOf, scenarioRecipes, sweepsOf, type RecipeViews } from './recipes.ts'

/**
 * The first line of the result when shared files expand the selection.
 * @param count - The count.
 * @param fallback - The fallback.
 * @returns The first line of the result when shared files expand the selection.
 */
function everyNote(
  count: number,
  fallback: NonNullable<Affected['everyScenarioFallback']>,
): string {
  const shared = `${count} changed ${count === 1 ? 'file is' : 'files are'} loaded by every scenario.`
  const choice =
    fallback === 'smoke'
      ? 'Added the smoke suite alongside checks covering those files.'
      : 'With no smoke suite containing check scenarios, added all check scenarios.'
  return `${shared} ${choice}`
}

/**
 * What playing `names` costs by their recent plays: the seconds of those with a history, summed,
 * and the names that have none yet.
 * @param ctx - The operation's context.
 * @param recipes - The recipes.
 * @param names - The names.
 * @returns What playing `names` costs by their recent plays.
 */
function playEstimate(ctx: Context, recipes: RecipeViews, names: readonly string[]) {
  const costs = playCosts(ctx.ws)
  const known = new Map(
    Object.entries(recipes)
      .filter(([name]) => names.includes(name))
      .flatMap(([name, recipe]) => {
        const cost = recipeCost(costs, name, recipe)
        return cost === undefined ? [] : [[name, cost.seconds] as const]
      }),
  )
  const unplayed = names.filter((name) => !known.has(name))
  return {
    playSeconds: [...known.values()].reduce((sum, seconds) => sum + seconds, 0),
    ...(unplayed.length > 0 ? { unplayed } : {}),
  }
}

/** What scenario affected says of a reach, with `reason` saying why it picked every check or none. */
export type ReachAffected = Affected & { readonly reason?: string }

/**
 * What scenario affected says of a change's reach by these recipes: the checks its loaded paths
 * select (a deleted one by what loaded it before the change), with the paths Godot doesn't load in
 * noScenario; every check for a reach of everything, and none for a reach of nothing, with `reason`
 * saying why.
 * @param ctx - The operation's context.
 * @param reach - The reach.
 * @param recipes - The recipes.
 * @returns What scenario affected says of a change's reach by these recipes.
 */
function affectedByRecipes(ctx: Context, reach: Reach, recipes: RecipeViews): ReachAffected {
  const loading = (checks: RecipeViews) =>
    scenarioLoads(ctx.ws, checks, (roots) => readBefore(reach, roots))
  const apart = apartIn(ctx.ws, (path) => reach.set.text(path, 'before'))
  if (reach.kind === 'paths') {
    const found = affectedScenarios(
      reach.loaded.map((change) => change.path),
      recipes,
      loading,
      apart,
    )
    return { ...found, noScenario: [...found.noScenario, ...reach.unloaded.map((c) => c.path)] }
  }
  const present = reach.set.paths.filter((c) => c.difference !== 'deleted').map((c) => c.path)
  const sweeps = byName(present, (path) => covering(sweepsOf(recipes), path))
  if (reach.kind === 'empty')
    return {
      scenarios: [],
      everyScenario: [],
      noScenario: reach.set.paths.map((change) => change.path),
      sweeps,
      reason: nothingReason(ctx, reach),
    }
  return {
    scenarios: Object.keys(checksOf(recipes)).map((name) => ({
      name,
      files: [],
      why: ['everything'],
    })),
    everyScenario: [],
    noScenario: [],
    sweeps,
    reason: `every check scenario: ${reach.reason}`,
  }
}

const byReach = new WeakMap<Reach, ReachAffected>()

/**
 * What scenario affected says of a change's reach by the checkout's recipes (affectedByRecipes),
 * worked out once for each reach, so a run's picks and the reasons it gives for them are one
 * reading.
 * @param ctx - The operation's context.
 * @param reach - The reach.
 * @returns What scenario affected says of a change's reach by the checkout's recipes.
 */
export function affectedByReach(ctx: Context, reach: Reach): ReachAffected {
  let found = byReach.get(reach)
  if (found === undefined) {
    found = affectedByRecipes(ctx, reach, scenarioRecipes(ctx))
    byReach.set(reach, found)
  }
  return found
}

/**
 * What the given files, the checkout's change (--changed) or the change since a commit affect.
 * @param ctx - The operation's context.
 * @param input - The input.
 * @param recipes - The recipes.
 * @returns What the given files, the checkout's change.
 */
async function changeAffects(
  ctx: Context,
  input: Readonly<{ files: readonly string[]; changed: boolean; since?: string | undefined }>,
  recipes: RecipeViews,
): Promise<ReachAffected> {
  const named = input.files.length > 0
  refuseNamedWith(named, input, 'files')
  const source = changeSourceOf(input)
  if (source !== undefined)
    return affectedByRecipes(ctx, reachOf(ctx.ws, changeSet(ctx.ws, source)), recipes)
  // selectFiles reads no selection as the whole project, which would name every check.
  if (!named)
    throw new ToolError(
      'INVALID_ARGUMENT',
      'scenario affected was given no change, and would read the whole project as changed: give the changed files, --changed (the uncommitted change) or --since REF (the change since a branch or commit).',
    )
  // Loaded late, as the checks register operations of their own.
  const { selectFiles } = await import('../checks/checks.ts')
  let head: ReturnType<typeof changeSet> | undefined
  return affectedScenarios(
    selectFiles(ctx.ws, input),
    recipes,
    (checks) => scenarioLoads(ctx.ws, checks),
    apartIn(ctx.ws, (path) =>
      (head ??= changeSet(ctx.ws, { kind: 'uncommitted' })).text(path, 'before'),
    ),
  )
}

define({
  name: 'scenario affected',
  description:
    "Suggest the check scenarios a change can break: for each given or changed file, the checks whose declared coverage includes it or, for a file none covers, those whose run loads it (the autoloads, the runner and the driver, and what they load, by the dependency graph test --changed uses, where a res:// folder a script names, as a scan's root, reaches every file under it, and a bare res:// the whole project: give a scan the narrowest root). A file every check loads goes in everyScenario and selects the smoke suite plus the checks that cover it. With no smoke suite containing check scenarios, it selects all checks. The note and everyScenarioFallback say which happened. A file no check covers or loads goes in noScenario (a doc, a tool's script, a file in a .gdignore'd folder, a GUT test, which test --changed runs). A change to the scenario manifest names the checks whose entries it added or changed (against HEAD, or the merge base with --since) and lists such sweeps apart, or goes in noScenario when it changed none. Each scenario's why says how the change picked it: covers (its script or declared coverage holds a changed file), loads (its run loads a changed file no check covers), smoke or all (it is in the smoke suite, or a check at all, for a file every check loads), manifest (its manifest entry changed) or everything (the change reaches every check, as the note says). A sweep (a recipe marked sweep: a tuning sweep, shot set or performance measurement, judged by a human) is listed separately under sweeps when its coverage includes a changed file. Use it to pick what to run after a change (--changed), or after commits (--since master, or HEAD~1); it needs files, --changed or --since, and refuses none. Its names field holds the checks' names on one line in manifest order, to pass to scenario run; scenario run --since plays the same checks in the same order, and job start \"scenario run\" -- --since REF plays them in the background. playSeconds is what they cost to play, from each one's median over its recent plays in any checkout, drawn as its recipe draws (scenario list shows each), and unplayed names those with no play yet.",
  schema: z
    .object({
      files: z
        .array(z.string())
        .default([])
        .describe(
          'The changed files, as paths in the checkout. Give files, --changed or --since: with none of them it refuses, rather than read the whole project as changed.',
        ),
      changed: z
        .boolean()
        .default(false)
        .describe(
          'Use every file that differs from HEAD, staged or not, and every new one. Default false.',
        ),
      since: z
        .string()
        .optional()
        .describe(
          'A commit, branch or tag: use every file changed since HEAD left it (from their merge base, so commits on it since add nothing), committed, staged or not, and every new one. Give files, changed or since, not two.',
        ),
    })
    .strict(),
  positional: ['files'],
  handler: async (ctx, input) => {
    const recipes = scenarioRecipes(ctx)
    const { reason, ...affected } = await changeAffects(ctx, input, recipes)
    const fallback = affected.everyScenarioFallback
    const note =
      reason ??
      (fallback === undefined ? undefined : everyNote(affected.everyScenario.length, fallback))
    return {
      ...(note === undefined ? {} : { note }),
      // The scenarios' names on one line, to give scenario run (or job start) as they are.
      names: affected.scenarios.map((scenario) => scenario.name).join(' '),
      ...playEstimate(
        ctx,
        recipes,
        affected.scenarios.map((scenario) => scenario.name),
      ),
      ...affected,
    }
  },
})
