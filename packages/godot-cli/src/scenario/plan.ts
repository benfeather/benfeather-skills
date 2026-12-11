import { ToolError } from '@benfeather-skills/engine-runtime'
import { z } from 'zod'

import type { Context } from '../core/operations.ts'
import { renders, type Render, vulkanPinning } from '../engine/visuals.ts'
import { outputPath, overwriteField } from '../output/output-path.ts'
import { runLimit, type Budget } from './budget.ts'
import type { NetworkView } from './copies.ts'
import { maxEarly, resolveRecipe, type Recipe, type RecipeView } from './recipes.ts'
import { shotFolder, type ScenarioTarget } from './shot-folder.ts'

export const scenarioInput = z
  .object({
    names: z
      .array(z.string())
      .default([])
      .describe(
        'Registered scenarios or suites (smoke) by name, or paths to driver .gd files, registered or not (a draft in .tmp/ included). Give names, changed or since, not two.',
      ),
    changed: z
      .boolean()
      .optional()
      .describe(
        'Play the check scenarios scenario affected --changed names for the uncommitted change (untracked files included), chosen when the run starts; none affected is a pass. Give names, changed or since, not two. Default false.',
      ),
    since: z
      .string()
      .optional()
      .describe(
        'A commit, branch or tag: play the check scenarios scenario affected --since names for the change since HEAD left it, committed or not, chosen when the run starts; none affected is a pass. Give names, changed or since, not two.',
      ),
    forward: z
      .array(z.string())
      .default([])
      .describe(
        "Game options, one argument each, added to each recipe's own and passed to the game unread; an unregistered driver gets these instead of its default --seed 1 --auto-start. On the CLI pass them after -- (scenario run x.gd --seed 1 -- --skip-to night); --forward is not a flag. --seed and --out are this operation's own flags, given before --: either after it is refused (SCENARIO_FLAG_AFTER_DASH).",
      ),
    seed: z.coerce
      .number()
      .int()
      .optional()
      .describe(
        "Pin the seed every copy plays: passed to the game as the profile's scenarios.seedFlag (--seed by default) N, after the recipe's own options, so it overrides a seed the recipe pins. A run given it shows no seed in its tally. Default: the recipe's, else the game's random one, which the tally shows for a replay.",
      ),
    repeat: z.coerce
      .number()
      .int()
      .min(1)
      .max(1000)
      .default(1)
      .describe('Play every scenario this many times in turn. Default 1.'),
    render: z
      .enum(renders)
      .optional()
      .describe(
        `How copies draw: headless, or each on a private virtual display of its own with software Vulkan or the GPU; gpu waits for the machine's GPU lease, one such run at a time. Default: headless with --no-shots, else the recipe's render if it pins one (aa_lod_shots pins gpu), else gpu for a recipe that takes shots or a run given --video, else headless, or software with --out. A recipe that takes shots refuses headless without --no-shots (SCENARIO_NEEDS_RENDER), and a --video refuses it. Software suits small scenes only: llvmpipe takes minutes a frame over a large level, so a copy drawn in software that logs a second hitch over 30 s, or hitches of 5 s or more summing over 90 s, before its scenario's first step stops the run, saying so; play a large level with --render gpu (and a --wait long enough for the GPU queue). ${vulkanPinning}`,
      ),
    noShots: z
      .boolean()
      .optional()
      .describe(
        "For a recipe that takes shots: play it headless (unless --render says otherwise) and save no shots, for a quick run that needs no pixels (a navmesh dump, a log check), without the GPU lease; each run's result warns that it took none. Refuses --out (SCENARIO_NO_SHOTS_OUT); no effect on other recipes. Default false: such a recipe refuses headless (SCENARIO_NEEDS_RENDER).",
      ),
    headlessClients: z
      .boolean()
      .optional()
      .describe(
        "With --render software or gpu, only the host draws: every other copy runs headless, so a host timed on the card (tests/sweeps/frame_sampler.gd, docs/testing/frame-times.md) has it to itself. A client that fails then fails the run but leaves the host playing to its end, so its later shots and frames are kept. Default: the recipe's headlessClients, else false: every copy draws.",
      ),
    out: z
      .string()
      .optional()
      .describe(
        "A folder for the copies' screenshots, in this checkout or (from a worktree) under the .tmp of the main checkout or a checkout holding this one; passed to the game as the profile's scenarios.outFlag (--out by default), after the recipe's own options. A folder already holding files under a .tmp/ folder is written among; elsewhere it is refused (OUTPUT_EXISTS) unless --overwrite. For multiple scenarios or --repeat above 1, each run writes to a subfolder <out>/<scenario>_<iteration>/, starting at 1 as in the job logs. One scenario run once writes directly into --out. The result names each run's shot folder; --plan shows the first iteration for each scenario. Registered drivers name their shots by role; an unregistered driver's host shoots into it and each other copy into a folder of its role's name inside it (client/), so no copy overwrites another's. Default: for a recipe that takes shots, run without --video, .tmp/scenarios/NAME/STAMP/ (the run prints it as its shots); else none. A check scenario (a registered recipe marked neither shots nor sweep) takes it only drawn on the GPU (--render gpu, or a recipe that pins it), and else refuses it (OUT_ON_CHECK): headless it draws no shots, and drawn in software, the default with --out, it runs out of memory (MEMORY_LIMIT).",
      ),
    video: z
      .string()
      .optional()
      .describe(
        "Record one copy of the run (--video-copy, the host unless given; no other copy is touched) to this .mp4, or to <scenario>.mp4 in this folder (a path with no extension), in this checkout or (from a worktree) under the .tmp of the main checkout or a checkout holding this one; an existing .mp4 under a .tmp/ folder is replaced, elsewhere refused (OUTPUT_EXISTS) unless --overwrite: Godot's --write-movie at its window's size, stepped at --video-fps so game time is video time; ffmpeg then encodes it as H.264 (CRF 23) and deletes Godot's AVI, and draws a frame sheet beside it, <name>.sheet.png (<name>.sheet-N.png, 24 frames a page), of --sheet-rate frames a second labelled with their time and a frame at each moment the driver marks by logging Scenario: mark at frame N: LABEL (this game's _mark() and screenshot() do), for an agent, who can't watch video. The run's video gives the path, duration, size, sheets and marks, and the job lists the mp4 and sheets as artifacts (merge evidence by path or job). Without ffmpeg it keeps the AVI at <name>.avi and says so. One run only (no --repeat or second scenario); the copy must draw (default --render gpu); it lifts the check budget and is never a reused pass.",
      ),
    overwrite: overwriteField,
    videoCopy: z
      .string()
      .optional()
      .describe('The copy --video records: host, client or earlyN. Default host.'),
    videoFps: z.coerce
      .number()
      .int()
      .min(1)
      .max(120)
      .optional()
      .describe(
        "Frames a second the recorded copy is stepped and recorded at (its --fixed-fps). Default the recipe's fixedFps, else 30.",
      ),
    sheetRate: z.coerce
      .number()
      .positive()
      .max(10)
      .optional()
      .describe("Frames a second of the video's sheet, beside its marks. Default 2."),
    port: z.coerce
      .number()
      .int()
      .min(0)
      .max(65535)
      .default(0)
      .describe(
        'The game port; each run has its own network namespace, so any port is safe. Default 0: a random one.',
      ),
    timeout: z.coerce
      .number()
      .positive()
      .optional()
      .describe(
        "Seconds before every copy of a run is stopped, and the check or shot budget lifted for this run. Default: the recipe's timeout, else 480, held to the profile's check budget (scenarios.checkBudget, 30 s by default) for a check, or its shot budget (scenarios.shotBudget, 90 s by default) for a shot recipe that isn't a sweep, unless the run records a --video.",
      ),
    plan: z
      .boolean()
      .default(false)
      .describe('Print the resolved recipes and options without playing anything. Default false.'),
    fresh: z
      .boolean()
      .default(false)
      .describe(
        'Play every scenario even if it already passed on this tree with these options. Default false: such a scenario returns its earlier pass.',
      ),
    alone: z
      .boolean()
      .optional()
      .describe(
        "Override the recipe: play the host by itself. Only for a recipe marked alone: true or a driver path: a registered recipe marked alone: false is refused (SCENARIO_NEEDS_COPIES), as its host would wait for peers that --alone never starts and fail as if the game were broken. scenario list shows each recipe's alone. Default: the recipe's own.",
      ),
    timed: z
      .boolean()
      .optional()
      .describe(
        "Override the recipe: a run drawn on the GPU takes the whole GPU lease and draws alone, for a driver path that times frames. Default: the recipe's own timed, false for a driver path.",
      ),
    early: z.coerce
      .number()
      .int()
      .min(0)
      .max(maxEarly)
      .optional()
      .describe(
        "Override the recipe's count of extra clients that join first. Default: the recipe's own.",
      ),
    late: z
      .string()
      .optional()
      .describe(
        "Override the recipe's late-joiner pattern: the client starts once the host's log matches it; an empty string starts it at once. Default: the recipe's own.",
      ),
    lateWait: z.coerce
      .number()
      .positive()
      .optional()
      .describe("Override the seconds to wait for the late pattern. Default: the recipe's own."),
    godotArgs: z
      .array(z.string())
      .default([])
      .describe('Engine options for every copy, before the script (--verbose...). Default [].'),
    wait: z.coerce
      .number()
      .nonnegative()
      .default(1800)
      .describe(
        'Seconds to wait for the checkout lease while another job (a gate, a scenario) holds it, and then for the engine slots and the GPU lease, naming their holders, before failing with RESOURCE_BUSY. Default 1800. Under job start it waits its turn in line however long, in the background.',
      ),
  })
  .strict()
/** A scenario run's options, as the run reads them. */
export type ScenarioInput = Readonly<
  Omit<z.output<typeof scenarioInput>, 'names' | 'forward' | 'godotArgs'>
> & {
  readonly names: readonly string[]
  readonly forward: readonly string[]
  readonly godotArgs: readonly string[]
}

/** One scenario as it will play: its recipe with the run's overrides, and every copy's options. */
export interface Plan {
  readonly name: string
  readonly recipe: RecipeView
  /** The game options as given: the recipe's own, then those after --, never read. */
  readonly args: readonly string[]
  /** Seconds before its copies are stopped. */
  readonly timeout: number
  /** The timeout is one of the profile's budgets: a run stopped there fails, saying so. */
  readonly budget?: Budget
  readonly unregistered?: true
  /** The folder its copies save shots in, passed to the game as the profile's outFlag. */
  readonly shots?: string
  /** The seed --seed pins, passed to the game as the profile's seedFlag. */
  readonly seed?: number
  /** The --fixed-fps its copies step at (pacing.ts); none for real time. */
  readonly stepFps?: number
  /** What the run's result must say it lacks: a recipe that takes shots, played with --no-shots. */
  readonly warning?: string
}

/**
 * The recipe with the run's overrides; an unregistered driver's options after -- replace its own.
 * @param ctx - The operation's context.
 * @param input - The input.
 * @param name - The name.
 * @returns The recipe with the run's overrides.
 */
function overridden(ctx: Context, input: ScenarioInput, name: string): Recipe & { adHoc?: true } {
  const recipe = resolveRecipe(ctx, name)
  return {
    ...recipe,
    ...(recipe.adHoc && input.forward.length > 0 ? { args: [] } : {}),
    ...(input.alone === undefined ? {} : { alone: input.alone }),
    ...(input.timed === undefined ? {} : { timed: input.timed }),
    ...(input.early === undefined ? {} : { early: input.early }),
    ...(input.late === undefined ? {} : { late: input.late === '' ? null : input.late }),
    ...(input.lateWait === undefined ? {} : { lateWait: input.lateWait }),
    ...(input.headlessClients === undefined ? {} : { headlessClients: input.headlessClients }),
  }
}

/**
 * One scenario as it will play: its recipe with the run's overrides, its options, and its time
 * limit. A recipe that takes shots, run with nowhere to save them, saves them under
 * .tmp/scenarios/. Its shot folder is an output (outputPath): a run planning again once its shots
 * have begun passes overwrite.
 * @param ctx - The operation's context.
 * @param input - The input.
 * @param network - The network.
 * @param target - The target.
 * @returns One scenario as it will play.
 */
export function scenarioPlan(
  ctx: Context,
  input: ScenarioInput,
  network: NetworkView,
  target: ScenarioTarget,
): Plan {
  const { name } = target
  const { adHoc, ...recipe } = overridden(ctx, input, name)
  // Copies run in the job's private project, which is deleted afterwards: keep --out in the checkout.
  const folder = (asked: string) =>
    outputPath(ctx, { asked, name: 'shots', kind: 'folder', overwrite: input.overwrite })
  const out = shotFolder(input, recipe, target)
  const shots = out === undefined || out === '' ? undefined : folder(out)
  const args = [...recipe.args, ...input.forward]
  const { peersFlag } = network
  const at = peersFlag === undefined ? -1 : recipe.args.lastIndexOf(peersFlag)
  if (at !== -1 && Number(recipe.args[at + 1]) > recipe.early + 1 && !recipe.alone)
    throw new ToolError(
      'SCENARIO_PEERS_MISMATCH',
      `${name} waits for more peers than its recipe starts.`,
    )
  return {
    name,
    recipe,
    args,
    ...runLimit(input, recipe, shots, network),
    ...(adHoc ? { unregistered: true as const } : {}),
    ...(shots === undefined ? {} : { shots }),
    ...(input.seed === undefined ? {} : { seed: input.seed }),
    ...lostShots(input, recipe, name),
  }
}

/**
 * The warning a run of a recipe that takes shots carries when --no-shots plays it without them.
 * @param input - The input.
 * @param recipe - The recipe.
 * @param name - The name.
 * @returns The warning a run of a recipe that takes shots carries when.
 */
function lostShots(
  input: ScenarioInput,
  recipe: Pick<RecipeView, 'shots'>,
  name: string,
): { warning?: string } {
  if (input.noShots !== true || recipe.shots !== true) return {}
  return {
    warning: `took no shots: --no-shots played ${name} without saving the shots its recipe takes`,
  }
}

/**
 * The roles of a recipe's copies: the host, and its early peers and client unless alone.
 * @param recipe - The recipe.
 * @returns The roles of a recipe's copies.
 */
export function copyRoles(recipe: Pick<RecipeView, 'alone' | 'early'>): string[] {
  return [
    'host',
    ...(recipe.alone
      ? []
      : [...Array.from({ length: recipe.early }, (_, i) => `early${i + 1}`), 'client']),
  ]
}

/**
 * A run's folder and log stem: its name with res:// dropped and each other character a path can't
 * hold as one segment an underscore, so tests/a/check.gd and tests/b/check.gd never share one.
 * @param name - The name.
 * @returns A run's folder and log stem.
 */
export const runStem = (name: string): string =>
  name.replace(/^res:\/\//u, '').replaceAll(/[^\w-]/gu, '_')

/**
 * The run's own render, else headless for a recipe that takes shots run with --no-shots, else the
 * recipe's, else gpu for a recipe that takes shots or a recording, else headless, or software when
 * it shoots --out.
 * @param input - The input.
 * @param plan - The plan.
 * @returns The run's own render, else headless for a recipe that takes shots run with.
 */
export function runRender(
  input: Parameters<typeof renderChoice>[0],
  plan: Parameters<typeof renderChoice>[1],
): Render {
  return renderChoice(input, plan).render
}

/**
 * How a run draws, as its result names it: `software for --out`, or `gpu` when pinned.
 * @param input - The input.
 * @param plan - The plan.
 * @returns How a run draws, as its result names it.
 */
export function renderLabel(
  input: Parameters<typeof renderChoice>[0],
  plan: Parameters<typeof renderChoice>[1],
): string {
  const { render, why } = renderChoice(input, plan)
  return why === undefined ? render : `${render} for ${why}`
}

/**
 * The run's render as runRender picks it, with what picked it when the run's options rather than
 * the run or the recipe did: --no-shots, a recording, or --out drawing a recipe that is otherwise
 * headless.
 * @param input - The input.
 * @param plan - The plan.
 * @returns The run's render as runRender picks it.
 */
export function renderChoice(
  input: {
    readonly render?: Render | undefined
    readonly video?: string | undefined
    readonly noShots?: boolean | undefined
  },
  plan: { readonly recipe: RecipeView; readonly shots?: string | undefined },
): { render: Render; why?: string } {
  if (input.render !== undefined) return { render: input.render }
  if (input.noShots === true && plan.recipe.shots === true)
    return { render: 'headless', why: '--no-shots' }
  if (plan.recipe.render !== undefined) return { render: plan.recipe.render }
  if (plan.recipe.shots === true) return { render: 'gpu' }
  if (input.video !== undefined) return { render: 'gpu', why: '--video' }
  return plan.shots === undefined ? { render: 'headless' } : { render: 'software', why: '--out' }
}

/**
 * Why a run stopped at its budget failed, and how to bring it under.
 * @param name - The name.
 * @param budget - The budget.
 * @returns Why a run stopped at its budget failed, and how to bring it under.
 */
export function overBudget(name: string, budget: Budget): string {
  const lifted = '--timeout lifts the budget for one run.'
  if (budget === 'shots')
    return `${name}'s copies were stopped at the budget of a shot scenario (scenarios.shotBudget), as a drawn run holds the machine's GPU while it plays: split it into recipes that each shoot one subject, or play it faster (--speed in its recipe's args, shorter waits and fewer settle frames through the game's debug commands); a shot set judged by a human rather than by its tally is a sweep (sweep: true), which scenario affected lists apart from the checks and merge plays only given --sweeps. ${lifted}`
  return `${name}'s copies were stopped at the budget of a check scenario (scenarios.checkBudget), as a check must not take minutes: play it faster (--speed 8 in its recipe's args, or a timer shortened through the game's debug commands), or, if it is a tuning sweep, shot set or performance measurement judged by a human rather than a check, mark its recipe sweep: true. ${lifted}`
}
