import { existsSync, mkdirSync, readdirSync } from 'node:fs'
import { basename, join } from 'node:path'

import { atomicJson, readJson } from 'dev-runtime'

import { config } from '../core/config.ts'
import { type Context, jobOf } from '../core/operations.ts'
import { launchWork } from '../workers/scenario.ts'
import type { NetworkView, ScenarioWork } from './scenario-copies.ts'
import {
  copyRoles,
  overBudget,
  renderLabel,
  runRender,
  seedPinned,
  type Plan,
  type ScenarioInput,
} from './scenario-plan.ts'
import type { CopyReport } from './scenario-verdict.ts'
import { runVideo, videoWork, type VideoReport } from './scenario-video.ts'

/** One play of one scenario. */
export interface ScenarioRun {
  readonly name: string
  readonly iteration: number
  readonly ok: boolean
  /** The seed it played, when its options left it random: replay it with -- --seed N. */
  readonly seed?: number
  readonly copies?: readonly CopyReport[]
  readonly error?: string
  /** Why it took fewer Godot slots than it started copies: the pool is smaller. */
  readonly note?: string
  /** The job whose pass on this tree, with these options, this run is. */
  readonly reused?: string
  /** What --video recorded of one copy. */
  readonly video?: VideoReport
  /** How its copies drew, and the option that picked it when not the run or the recipe did. */
  readonly render?: string
}

/** One run of a scenario: the network and project it plays in, its plan, and its repeat's index. */
export interface ScenarioTurn {
  readonly network: NetworkView
  readonly project: string
  readonly plan: Plan
  readonly i: number
}

/** The work record of a run's worker, in the run's own folder of the job. */
function scenarioWork(ctx: Context, input: ScenarioInput, turn: ScenarioTurn): ScenarioWork {
  const { network, project, plan, i } = turn
  const directory = join(
    jobOf(ctx).directory,
    'scenarios',
    `${basename(plan.name).replaceAll(/[^\w-]/gu, '_')}_${i + 1}`,
  )
  mkdirSync(directory, { recursive: true })
  // A private namespace makes this deterministic port safe across jobs; honor explicit ports.
  return {
    network,
    godotArgs: input.godotArgs,
    executable: config(ctx.ws).engine.executable,
    project,
    recipe: plan.recipe,
    args: plan.args,
    directory,
    port: input.port || 24000 + Math.floor(Math.random() * 10000),
    timeout: plan.timeout,
    render: runRender(input, plan),
    ...(plan.unregistered ? { ownShots: true as const } : {}),
    ...(plan.recipe.headlessClients === true ? { headlessClients: true as const } : {}),
    ...(input.video === undefined
      ? {}
      : { video: videoWork(input, plan.recipe.fixedFps, directory) }),
  }
}

/** Each screenshot the copies wrote under --out, as an artifact of the job. */
function shotArtifacts(ctx: Context, args: readonly string[]): void {
  const out = args[args.lastIndexOf('--out') + 1] ?? ''
  if (!args.includes('--out') || out === '' || !existsSync(out)) return
  for (const path of readdirSync(out, { recursive: true, withFileTypes: true }).filter((item) =>
    item.isFile(),
  ))
    jobOf(ctx).artifact(join(path.parentPath, path.name))
}

export async function scenarioIteration(
  ctx: Context,
  input: ScenarioInput,
  turn: ScenarioTurn,
): Promise<ScenarioRun> {
  const { network, plan, i } = turn
  ctx.signal.throwIfAborted()
  const work = scenarioWork(ctx, input, turn)
  const file = join(work.directory, 'input.json')
  atomicJson(file, work)
  for (const role of copyRoles(plan.recipe))
    jobOf(ctx).artifact(join(work.directory, `${role}.log`))
  const label = `scenario_${basename(plan.name)}_${i + 1}`
  const { result, note } = await launchWork(ctx, work, file, label)
  const output = join(work.directory, 'result.json')
  const data = existsSync(output)
    ? readJson<{ ok: boolean; copies?: CopyReport[]; error?: string }>(output)
    : { ok: false, error: result.output }
  if (existsSync(output)) jobOf(ctx).artifact(output)
  shotArtifacts(ctx, plan.args)
  // A random seed is the one thing a failure needs to be replayed; a pinned one is in the recipe.
  const seed = seedPinned(plan.args, network.seedFlag)
    ? undefined
    : data.copies?.find((copy) => copy.seed !== undefined)?.seed
  const stopped = plan.budget === true && data.copies?.some((copy) => copy.timedOut === true)
  return {
    name: plan.name,
    iteration: i + 1,
    render: renderLabel(input, plan),
    ...(seed === undefined ? {} : { seed }),
    ...data,
    ...(stopped === true ? { error: overBudget(plan.name, plan.timeout) } : {}),
    ok: result.exitCode === 0 && data.ok,
    ...(note === undefined || note === '' ? {} : { note }),
    // A recording that left no video fails the run.
    ...(await runVideo(ctx, input, work)),
  }
}
