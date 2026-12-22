import { relative } from 'node:path'

import { readJson, ToolError } from '@benfeather-skills/engine-runtime'
import { z } from 'zod'

import { config, type ProjectConfig } from '../core/config.ts'
import { localPath } from '../core/context.ts'
import type { Context } from '../core/operations.ts'
import { schemaProblems } from '../core/schema-problems.ts'
import { renders } from '../engine/visuals.ts'
import { unpaced } from './pacing.ts'

/** The most early clients a run starts: each is a Godot process beside the host and client. */
export const maxEarly = 15

/** One scenario's recipe: its driver, options and how its copies play. */
export const recipeSchema = z
  .object({
    script: z.string().describe('The driver script, as a path in the checkout.'),
    args: z
      .array(z.string())
      .describe('Game options every copy gets, before any given after -- (often --seed 1).'),
    alone: z
      .boolean()
      .describe(
        'Play the host by itself: no client joins, and the host waits for no peer. false (host and client) refuses scenario run --alone (SCENARIO_NEEDS_COPIES), as the host would wait for peers that never start.',
      ),
    early: z
      .number()
      .int()
      .nonnegative()
      .max(maxEarly)
      .default(0)
      .describe(
        `Extra clients that join as soon as the host is up, before the client: at most ${String(maxEarly)}, as each is a Godot process. Default 0.`,
      ),
    late: z
      .string()
      .nullable()
      .default(null)
      .describe(
        "A regular expression the host's log must match before the client starts, for a late joiner; null starts it once the host is up. Default null.",
      ),
    lateWait: z
      .number()
      .positive()
      .default(120)
      .describe('Seconds to wait for the late pattern before the run fails. Default 120.'),
    covers: z
      .array(z.string())
      .default([])
      .describe('Source paths or folders the scenario covers, for scenario affected. Default [].'),
    render: z
      .enum(renders)
      .optional()
      .describe(
        "How its copies draw when the run doesn't say: gpu for a scenario that times the GPU or needs its speed. Default: headless, or software with --out.",
      ),
    headlessClients: z
      .boolean()
      .optional()
      .describe(
        "When it draws, only the host does: every other copy runs headless, as the run's --headless-clients, which overrides it. For a scenario that times the host on the card, or whose drawing clients would only slow it. Default false: every copy draws.",
      ),
    shots: z
      .boolean()
      .optional()
      .describe(
        "The scenario exists to take screenshots, which a headless copy can't: it draws on the GPU when neither the run nor render says otherwise, and a run with --render headless is refused up front (SCENARIO_NEEDS_RENDER) unless it gives --no-shots, which plays it headless and saves none. A run with neither --out (before or after --) nor --video saves its shots in .tmp/scenarios/NAME/STAMP/. Default false: a recipe marked neither shots nor sweep is a check, which refuses --out (OUT_ON_CHECK) unless drawn on the GPU (--render gpu).",
      ),
    sweep: z
      .boolean()
      .optional()
      .describe(
        "The scenario is a sweep, not a check: a human-judged tuning sweep, shot set or performance measurement, whose verdict is read by eye or from its numbers, not from its tally. scenario affected and merge never pick one, by its covers or by what it loads; it plays only by name, and the check budget (scenarios.checkBudget) doesn't hold it. Its covers name what it shoots or measures, which scenario affected lists apart under sweeps. Default false: a check. (Not godot-cli seed sweep's seed sweeps.)",
      ),
    timed: z
      .boolean()
      .optional()
      .describe(
        "The scenario times frames on the card (frame times, hitches, a host's cost), so a run drawn on the GPU takes every slot of the machine's GPU lease and draws alone: another job's drawing would get into its times. A whole frame's time includes presenting the copy's window. Default false: a drawn run takes one slot and shares the card with other runs that make pictures, as a settled shot is the same however busy the card is.",
      ),
    timeout: z
      .number()
      .positive()
      .optional()
      .describe(
        "Seconds before its copies are stopped when the run doesn't say, for a sweep longer than the default. A check's run stops at the profile's check budget (scenarios.checkBudget, 30 s by default), and a shot recipe's at its shot budget (scenarios.shotBudget, 90 s by default), if that is sooner. Default 480.",
      ),
    memoryGB: z
      .number()
      .positive()
      .optional()
      .describe(
        "The resident memory in GB each of its copies may hold, in place of the profile's engine.memoryGB, for a scenario that needs more: a drawn whole level holds Vulkan's shader cache in host RAM. Past it the run fails MEMORY_LIMIT; GODOT_CLI_MEMORY_GB still overrides it for one run. Default: engine.memoryGB.",
      ),
    realTime: z
      .boolean()
      .optional()
      .describe(
        "The scenario must play at real time: its driver or the game reads the wall clock (say why in the driver), or it measures real time. Under the profile's scenarios.pacing it is never stepped, and needs no speed flag. A timed recipe plays at real time already. Default false.",
      ),
    fixedFps: z
      .number()
      .int()
      .positive()
      .max(1000)
      .optional()
      .describe(
        "Step its copies with Godot's --fixed-fps at this many frames per second: each frame plays 1/fixedFps s of game time as fast as the machine can, so a minute of night takes what its frames cost. For a scenario played alone whose game and driver time themselves by the game's clock (GameClock), not Time.get_ticks_msec(); copies stepped apart over a network drift from one another. A drawn copy stepped above the frame rate the card draws it at plays slower than real time. Default: the profile's scenarios.pacing step for a recipe played alone, neither timed nor realTime (drawnFps when it draws, headlessFps headless), else real time.",
      ),
  })
  .strict()
export type Recipe = z.infer<typeof recipeSchema>
/** The profile's scenario settings, as a run reads them. */
export type NetworkView = Readonly<
  Omit<NonNullable<ProjectConfig['scenarios']>, 'commonArgs' | 'suites' | 'smokeWhen'>
> & {
  readonly commonArgs: readonly string[]
  readonly suites: Readonly<Record<string, readonly string[]>>
}

/** A recipe as a run reads it: nothing changes one once it is parsed. */
export type RecipeView = Readonly<Omit<Recipe, 'args' | 'covers'>> & {
  readonly args: readonly string[]
  readonly covers: readonly string[]
}
/** The manifest's recipes by name, as a run reads them. */
export type RecipeViews = Readonly<Record<string, RecipeView>>
/**
 * Why a late-joiner recipe may deadlock, or null. The runner tells the host to wait for one peer
 * (the recipe's own peers flag overrides it) and starts the client only once the late marker shows,
 * so a host that waits for its Crew before it logs the marker (with --auto-start or --dev) waits
 * for a client that never comes, and the run fails at lateWait with no tally.
 * @param recipe - The recipe.
 * @param peersFlag - The peers flag.
 * @returns Why a late-joiner recipe may deadlock, or null.
 */
export function lateJoinerRisk(recipe: RecipeView, peersFlag: string | undefined): string | null {
  const late = recipe.late ?? ''
  if (late === '' || recipe.alone || peersFlag === undefined || peersFlag === '') return null
  const args = [peersFlag, '1', ...recipe.args]
  const peers = Number(args[args.lastIndexOf(peersFlag) + 1])
  if (!(peers > recipe.early)) return null
  const told = `${peersFlag} ${peers}${recipe.args.includes(peersFlag) ? '' : ", the runner's default"}`
  return `the host is told to wait for ${peers} peer${peers === 1 ? '' : 's'} (${told}) but only ${recipe.early} join${recipe.early === 1 ? 's' : ''} before the late marker, so a host that waits for its Crew before logging "${late}" never logs it; unless the driver starts the tour itself, add ${peersFlag} ${recipe.early} to the recipe's args`
}

/**
 * A host that never logged its ready line: a start the machine's load starved, or a hung launch.
 * @param pattern - The pattern.
 * @param seconds - The seconds.
 * @returns A host that never logged its ready line.
 */
export const hostNotReady = (pattern: string, seconds: number): ToolError =>
  new ToolError(
    'HOST_NOT_READY',
    `The host didn't start within ${seconds} s: it never logged the ready line /${pattern}/, so its peers never started. A start this slow is the machine's load or a hung launch, not the scenario's budget: rerun it, or read host.log for where it hung.`,
    null,
    { retryable: true },
  )

/**
 * The failure of a run whose host never logged the recipe's late marker, and why it may not have.
 * @param recipe - The recipe.
 * @param peersFlag - The peers flag.
 * @returns The failure of a run whose host never logged the recipe's late marker, and why it may
 *   not have.
 */
export function lateMarkerMissed(
  recipe: RecipeView & Readonly<{ late: string }>,
  peersFlag: string | undefined,
): ToolError {
  const risk = lateJoinerRisk(recipe, peersFlag)
  return new ToolError(
    'LATE_MARKER_TIMEOUT',
    `The host never logged the late marker /${recipe.late}/ within ${recipe.lateWait} s, so the late joiner never started${risk === null ? '' : `: ${risk}`}.`,
  )
}

/**
 * The manifest's recipes by name, parsed; none when the profile keeps no scenarios. An entry that
 * doesn't match the recipe schema fails SCENARIO_INVALID, naming each entry and its fields.
 * @param context - The context.
 * @param context.ws - The checkout.
 * @returns The manifest's recipes by name, parsed.
 */
export function scenarioRecipes({ ws }: Pick<Context, 'ws'>): Record<string, Recipe> {
  const profile = config(ws).scenarios
  if (!profile) return {}
  const parsed = z
    .record(z.string(), recipeSchema)
    .safeParse(readJson(localPath(ws, profile.manifest, true)))
  if (parsed.success) {
    const problems = unpaced(parsed.data, profile.pacing)
    if (problems.length === 0) return parsed.data
    throw new ToolError(
      'SCENARIO_INVALID',
      `${profile.manifest} has recipes the profile's scenarios.pacing refuses: ${problems.join('; ')}.`,
      { manifest: profile.manifest, problems },
    )
  }
  const problems = schemaProblems(parsed.error.issues)
  throw new ToolError(
    'SCENARIO_INVALID',
    `${profile.manifest} has entries that don't match the recipe schema (scenario register --help lists its fields): ${problems.join('; ')}.`,
    { manifest: profile.manifest, problems },
  )
}

/** The options an unregistered driver gets when none follow --, as master's run_scenarios.sh. */
const adHocArgs = ['--seed', '1', '--auto-start']

export function resolveRecipe(ctx: Context, name: string): Recipe & { adHoc?: true } {
  const recipes = scenarioRecipes(ctx)
  const script = name.replace(/^res:\/\//u, '')
  const recipe = recipes[name] ?? Object.values(recipes).find((r) => r.script === script)
  if (recipe) {
    localPath(ctx.ws, recipe.script, true)
    return recipe
  }
  // A path to a driver plays as-is, so a draft can be tried before scenario register.
  if (script.endsWith('.gd')) {
    const path = relative(ctx.ws.root, localPath(ctx.ws, script, true))
    if (path === config(ctx.ws).scenarios?.runner)
      throw new ToolError('SCENARIO_NOT_FOUND', `${name} is the runner, not a driver.`)
    return { ...recipeSchema.parse({ script: path, args: adHocArgs, alone: false }), adHoc: true }
  }
  throw new ToolError(
    'SCENARIO_NOT_FOUND',
    `${name} is not a registered scenario. Use scenario list, or pass a driver's path (a .gd file); helpers are not drivers.`,
  )
}

/**
 * The recipes `keep` holds, by name in manifest order.
 * @param recipes - The recipes.
 * @param keep - The keep.
 * @returns The recipes `keep` holds, by name in manifest order.
 */
const recipesWhere = <R extends RecipeView>(
  recipes: Readonly<Record<string, R>>,
  keep: (recipe: R) => boolean,
): Record<string, R> => Object.fromEntries(Object.entries(recipes).filter(([, r]) => keep(r)))

/**
 * The recipes that are checks (not marked sweep), in manifest order: the order scenario affected
 * and scenario run --since both list their picks in, so either list replays as the other.
 * @param recipes - The recipes.
 * @returns The recipes that are checks.
 */
export const checksOf = <R extends RecipeView>(
  recipes: Readonly<Record<string, R>>,
): Record<string, R> => recipesWhere(recipes, (recipe) => recipe.sweep !== true)

/**
 * The recipes marked sweep, in manifest order.
 * @param recipes - The recipes.
 * @returns The recipes marked sweep, in manifest order.
 */
export const sweepsOf = <R extends RecipeView>(
  recipes: Readonly<Record<string, R>>,
): Record<string, R> => recipesWhere(recipes, (recipe) => recipe.sweep === true)
