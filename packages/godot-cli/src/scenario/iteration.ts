import { existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'

import { atomicJson, readJson, type Render } from '@benfeather-skills/engine-runtime'

import { config } from '../core/config.ts'
import { type Context, jobOf } from '../core/operations.ts'
import { launchWork, type RunMemory } from '../workers/scenario-launch.ts'
import type { CopiesOutcome, ScenarioWork } from './copies.ts'
import {
  copyRoles,
  renderLabel,
  runRender,
  runStem,
  type Plan,
  type ScenarioInput,
} from './plan.ts'
import { keepShaders, userData } from './user-data.ts'
import { runVideo, videoWork, type VideoReport } from './video.ts'

/** One play of one scenario. */
export interface ScenarioRun {
  readonly name: string
  readonly iteration: number
  readonly ok: boolean
  /** The seed it played, when its options left it random: replay it with --seed N. */
  readonly seed?: number
  readonly copies?: CopiesOutcome['copies']
  readonly error?: string
  /** Why it took fewer Godot slots than it started copies (the pool is smaller), or played again. */
  readonly note?: string
  /** The job whose pass on this tree, with these options, this run is. */
  readonly reused?: string
  /** What --video recorded of one copy. */
  readonly video?: VideoReport
  /** How its copies drew, and the option that picked it when not the run or the recipe did. */
  readonly render?: string
  /** The folder its copies saved shots in. */
  readonly shots?: string
  /** What it lacks that its recipe promises: shots, played with --no-shots. */
  readonly warning?: string
  /** Its play's wall time, after its waits for the GPU and engine slots. */
  readonly seconds?: number
  /** The most one of its processes held resident, and the per-process limit it ran under. */
  readonly memory?: RunMemory
  /** The wall time its copies had, in seconds, and the budget that set it, if one did. */
  readonly timeout?: number
  readonly budget?: NonNullable<Plan['budget']>
  /** The copy that stalled drawing in software, which stopped the run. */
  readonly stall?: CopiesOutcome['stall']
}

/** One run of a scenario: the network and project it plays in, its plan, and its repeat's index. */
export interface ScenarioTurn {
  readonly network: ScenarioWork['network']
  readonly project: string
  /** The version of the Godot that plays it, where that decides how it draws (embeddedVersion). */
  readonly engineVersion: string | undefined
  readonly plan: Plan
  readonly i: number
  /** Its port, unless the run names one: no other play of the run has it. */
  readonly port: number
  /** The scenario's recent peak for each way it drew (recentPeaks), which each copy claims. */
  readonly peaksGB: NonNullable<ScenarioWork['peaksGB']>
}

/** The seconds a host that others join has to log the profile's ready line. */
const hostStartup = 60

/**
 * The work record of a run's worker, in the run's own folder of the job.
 * @param ctx - The operation's context.
 * @param input - The input.
 * @param turn - The turn.
 * @returns The work record of a run's worker, in the run's own folder of the job.
 */
function scenarioWork(ctx: Context, input: ScenarioInput, turn: ScenarioTurn): ScenarioWork {
  const { network, project, plan, i } = turn
  const directory = join(jobOf(ctx).directory, 'scenarios', `${runStem(plan.name)}_${i + 1}`)
  // A play again starts as the first did, with nothing of that one's.
  rmSync(directory, { recursive: true, force: true })
  mkdirSync(directory, { recursive: true })
  const render = runRender(input, plan)
  return {
    network,
    godotArgs: input.godotArgs,
    executable: config(ctx.ws).engine.executable,
    ...(turn.engineVersion === undefined ? {} : { engineVersion: turn.engineVersion }),
    knownErrors: config(ctx.ws).engine.knownErrors,
    project,
    recipe: plan.recipe,
    args: plan.args,
    ...(plan.seed === undefined ? {} : { seed: plan.seed }),
    ...(plan.shots === undefined ? {} : { shots: plan.shots }),
    directory,
    userData: userData(ctx, directory, render !== 'headless'),
    port: input.port || turn.port,
    timeout: plan.timeout,
    startup: hostStartup,
    render,
    peaksGB: turn.peaksGB,
    ...(plan.unregistered ? { ownShots: true as const } : {}),
    ...(plan.recipe.headlessClients === true ? { headlessClients: true as const } : {}),
    ...(plan.stepFps === undefined ? {} : { stepFps: plan.stepFps }),
    ...(input.video === undefined
      ? {}
      : { video: videoWork(input, plan.recipe.fixedFps, directory) }),
  }
}

/**
 * Each screenshot the copies wrote under --out, as an artifact of the job.
 * @param ctx - The operation's context.
 * @param shots - The shots.
 */
function shotArtifacts(ctx: Context, shots: string | undefined): void {
  if (shots === undefined || !existsSync(shots)) return
  for (const path of readdirSync(shots, { recursive: true, withFileTypes: true }).filter((item) =>
    item.isFile(),
  ))
    jobOf(ctx).artifact(join(path.parentPath, path.name))
}

/**
 * Whether a run's seed is pinned, so it replays as it is: by --seed, or by the profile's seed flag
 * among its recipe's own options (`--seed N` or `--seed=N`), never by the words after --.
 * @param plan - The plan.
 * @param flag - The flag.
 * @returns Whether a run's seed is pinned, so it replays as it is.
 */
export function seedPinned(plan: Pick<Plan, 'seed' | 'recipe'>, flag: string): boolean {
  if (plan.seed !== undefined) return true
  return plan.recipe.args.some((arg) => arg === flag || arg.startsWith(`${flag}=`))
}

/**
 * What a run played, as its result names it: the scenario and repeat, how it drew, where it saved
 * its shots, and the seed it played when its options left it random.
 * @param input - The input.
 * @param turn - The turn.
 * @param copies - The copies.
 * @returns What a run played, as its result names it.
 */
function playedAs(
  input: ScenarioInput,
  turn: ScenarioTurn,
  copies: CopiesOutcome['copies'] | undefined,
): Pick<ScenarioRun, 'name' | 'iteration' | 'render' | 'shots' | 'seed' | 'warning'> {
  const { network, plan, i } = turn
  // A random seed is the one thing a failure needs to be replayed; a pinned one is in the recipe.
  const seed = seedPinned(plan, network.seedFlag)
    ? undefined
    : copies?.find((copy) => copy.seed !== undefined)?.seed
  return {
    name: plan.name,
    iteration: i + 1,
    render: renderLabel(input, plan),
    ...(plan.shots === undefined ? {} : { shots: plan.shots }),
    ...(plan.warning === undefined ? {} : { warning: plan.warning }),
    ...(seed === undefined ? {} : { seed }),
  }
}

/** A play's run before its recording is encoded, and the work record it played. */
export interface PlayedIteration {
  readonly run: ScenarioRun
  readonly work: ScenarioWork
  /** How its copies were admitted to draw: the plan its turn found, which may differ from the run's. */
  readonly granted: Render
  /** Its host was too slow for the copies that wait on it, or its worker outlived its own cap. */
  readonly overdue: boolean
}

/**
 * Plays one iteration and reads its verdict. A recording stays as Godot wrote it: finishIteration
 * encodes it, after the play's GPU turn.
 * @param ctx - The operation's context.
 * @param input - The input.
 * @param turn - The turn.
 * @returns The played iteration.
 */
export async function scenarioIteration(
  ctx: Context,
  input: ScenarioInput,
  turn: ScenarioTurn,
): Promise<PlayedIteration> {
  const { plan, i } = turn
  ctx.signal.throwIfAborted()
  const work = scenarioWork(ctx, input, turn)
  const file = join(work.directory, 'input.json')
  atomicJson(file, work)
  for (const role of copyRoles(plan.recipe))
    jobOf(ctx).artifact(join(work.directory, `${role}.log`))
  const label = `scenario_${runStem(plan.name)}_${i + 1}`
  const { result, note, seconds, memory, render } = await launchWork(ctx, work, file, label)
  const output = join(work.directory, 'result.json')
  const outcome: Partial<CopiesOutcome> & { ok: boolean } = existsSync(output)
    ? readJson(output)
    : { ok: false, error: result.output }
  const { hostLate, ...data } = outcome
  if (existsSync(output)) jobOf(ctx).artifact(output)
  shotArtifacts(ctx, plan.shots)
  const run: ScenarioRun = {
    ...playedAs(input, turn, data.copies),
    ...data,
    timeout: plan.timeout,
    ...(plan.budget === undefined ? {} : { budget: plan.budget }),
    ok: result.exitCode === 0 && data.ok,
    seconds: Math.round(seconds),
    ...(memory === undefined ? {} : { memory }),
    ...(note === undefined || note === '' ? {} : { note }),
  }
  if (run.ok) keepShaders(ctx, work.userData)
  return { run, work, granted: render, overdue: hostLate === true || result.timedOut }
}

/**
 * The played run with its recording encoded, if it made one: a recording that left no video fails
 * it.
 * @param ctx - The operation's context.
 * @param input - The input.
 * @param playedIteration - The played iteration.
 * @param playedIteration.run - The run.
 * @param playedIteration.work - The work.
 * @returns The played run with its recording encoded, if it made one.
 */
export async function finishIteration(
  ctx: Context,
  input: ScenarioInput,
  { run, work }: PlayedIteration,
): Promise<ScenarioRun> {
  return { ...run, ...(await runVideo(ctx, input, { ...work, scenario: run.name })) }
}
