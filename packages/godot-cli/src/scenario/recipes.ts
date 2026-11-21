import { writeFileSync } from 'node:fs'
import { relative } from 'node:path'

import { readJson, ToolError } from 'dev-runtime'
import { z } from 'zod'

import { config } from '../core/config.ts'
import { localPath } from '../core/context.ts'
import { present } from '../core/narrow.ts'
import { define, type Context } from '../core/operations.ts'
import { renders } from '../engine/visuals.ts'
import { unpaced } from './pacing.ts'

/** The most early clients a run starts: each is a Godot process beside the host and client. */
export const maxEarly = 15

const recipeSchema = z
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
      .describe(
        `Extra clients that join as soon as the host is up, before the client: at most ${String(maxEarly)}, as each is a Godot process.`,
      ),
    late: z
      .string()
      .nullable()
      .describe(
        "A regular expression the host's log must match before the client starts, for a late joiner; null starts it once the host is up.",
      ),
    lateWait: z
      .number()
      .positive()
      .describe('Seconds to wait for the late pattern before the run fails.'),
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
        "The scenario is a sweep, not a check: a human-judged tuning sweep, shot set or performance measurement, whose verdict is read by eye or from its numbers, not from its tally. scenario affected and merge never pick one, by its covers or by what it loads; it plays only by name, and the check budget (scenarios.checkBudget) doesn't hold it. Its covers name what it shoots or measures, which scenario affected lists apart under sweeps. Default false: a check. (Not godot-dev seed sweep's seed sweeps.)",
      ),
    timed: z
      .boolean()
      .optional()
      .describe(
        "The scenario times frames on the card (frame times, hitches, a host's cost), so a run drawn on the GPU takes both slots of the machine's GPU lease and draws alone: another job's drawing would get into its times. Default false: a drawn run takes one slot and shares the card with one other run that makes pictures, as a settled shot is the same however busy the card is.",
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
        "The resident memory in GB each of its copies may hold, in place of the profile's engine.memoryGB, for a scenario that needs more: a drawn whole level holds Vulkan's shader cache in host RAM. Past it the run fails MEMORY_LIMIT; GODOT_DEV_MEMORY_GB still overrides it for one run. Default: engine.memoryGB.",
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
 * The manifest's recipes by name, parsed; none when the profile keeps no scenarios. An entry that
 * doesn't match the recipe schema fails SCENARIO_INVALID, naming each entry and its fields.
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
  const problems = parsed.error.issues.map((issue) => {
    const message = issue.message.replace(
      /^Invalid input: expected (\w+), received undefined$/u,
      'missing (a $1)',
    )
    return issue.path.length === 0 ? message : `${issue.path.map(String).join('.')}: ${message}`
  })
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
    return {
      script: path,
      args: adHocArgs,
      alone: false,
      early: 0,
      late: null,
      lateWait: 120,
      covers: [],
      adHoc: true,
    }
  }
  throw new ToolError(
    'SCENARIO_NOT_FOUND',
    `${name} is not a registered scenario. Use scenario list, or pass a driver's path (a .gd file); helpers are not drivers.`,
  )
}

define({
  name: 'scenario register',
  description:
    'Add or replace a scenario recipe in the manifest from validated JSON, and write the manifest through the formatter the gate checks. Use it once a driver passes as a path with scenario run. It warns when a late-joiner recipe lets fewer peers join before its late marker than the host waits for (the runner passes the peers flag as 1 unless the args give their own), which deadlocks a host that waits for its Crew before logging the marker.',
  schema: z
    .object({
      name: z
        .string()
        .regex(/^[a-z0-9_]+$/u)
        .describe('The name to run it by: lower-case letters, digits and underscores.'),
      recipe: recipeSchema.describe('How the scenario plays.'),
    })
    .strict(),
  exclusive: true,
  handler: async (ctx, input) => {
    localPath(ctx.ws, input.recipe.script, true)
    const recipes = scenarioRecipes(ctx)
    const refused = unpaced({ [input.name]: input.recipe }, config(ctx.ws).scenarios?.pacing)
    if (refused.length > 0) throw new ToolError('SCENARIO_INVALID', `${refused.join('; ')}.`)
    recipes[input.name] = input.recipe
    const manifest = present(config(ctx.ws).scenarios, 'the scenarios config').manifest
    writeFileSync(
      localPath(ctx.ws, manifest),
      JSON.stringify(
        Object.fromEntries(Object.entries(recipes).toSorted((a, b) => a[0].localeCompare(b[0]))),
        null,
        2,
      ) + '\n',
    )
    // Through the formatter the gate's format step checks, so the commit that adds it passes.
    const { formatFiles } = await import('../format/format.ts')
    await formatFiles(ctx, { files: [manifest], changed: false, check: false })
    const risk = lateJoinerRisk(
      input.recipe,
      present(config(ctx.ws).scenarios, 'the scenarios config').peersFlag,
    )
    return {
      registered: input.name,
      formatted: manifest,
      ...(risk === null ? {} : { warning: `Registered, but ${risk}.` }),
    }
  },
})
