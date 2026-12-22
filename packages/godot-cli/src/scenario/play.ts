import { rmSync } from 'node:fs'

import type { Render } from '@benfeather-skills/engine-runtime'

import type { Context } from '../core/operations.ts'
import { engineProject, ensureImportCache, type ImportCacheReport } from '../engine/godot.ts'
import {
  finishIteration,
  scenarioIteration,
  type ScenarioRun,
  type ScenarioTurn,
} from './iteration.ts'
import type { Plan, ScenarioInput } from './plan.ts'
import { recentPeaks, recordPlayTime } from './play-times.ts'
import type { PlayedOn, ScenarioReuse } from './reuse.ts'
import { sitedPlan } from './visible-driver.ts'

/** What scenario run plays: its plans, which an earlier pass covers, its network and shot stems. */
export interface ScenarioPlay {
  readonly plans: readonly Plan[]
  readonly reuse: ScenarioReuse
  readonly network: ScenarioTurn['network']
  readonly stems: ReadonlyMap<string, string>
}

/** What a scenario run played: each run, the earlier passes it returns, and the import it ran first. */
export interface Played {
  readonly runs: readonly ScenarioRun[]
  readonly reused: readonly ScenarioRun[]
  readonly importCache?: ImportCacheReport | null
}

/**
 * A play as its turn found the tree: its plan, the recent peaks its copies claim by, whether the
 * tree moved since the project was built, and the import the turn ran first.
 */
export interface TurnPlan {
  readonly plan: Plan
  readonly peaksGB: ScenarioTurn['peaksGB']
  readonly moved: boolean
  readonly importCache: ImportCacheReport | null
}

/**
 * The turns a run's plays take (turns.ts: each takes the GPU and engines it needs for itself):
 * `turn` plays one iteration in the context it gives, with its plan as it found the tree, and
 * `playedOn` says what they all played on, for the passes to keep.
 */
export interface IterationTurns {
  readonly turn: <T>(plan: Plan, play: (ctx: Context, now: TurnPlan) => Promise<T>) => Promise<T>
  readonly playedOn: () => PlayedOn
}

/**
 * `run`, its play time and memory recorded in the history when its scenario is registered
 * (play-times.ts), under the render it was admitted to draw in (`granted`): a recipe changed while
 * the play waited for its turn plays, and is recorded, as its turn found it.
 * @param ctx - The operation's context.
 * @param plan - The plan.
 * @param granted - The granted.
 * @param run - The run.
 * @returns The scenario run.
 */
async function recorded(
  ctx: Context,
  plan: Plan,
  granted: Render,
  run: ScenarioRun,
): Promise<ScenarioRun> {
  if (plan.unregistered !== true && run.seconds !== undefined)
    await recordPlayTime(ctx.ws, {
      name: plan.name,
      render: granted,
      seconds: run.seconds,
      ...run.memory,
      ok: run.ok,
      at: new Date().toISOString(),
    })
  return run
}

/**
 * Plays the scenarios `reuse` leaves to play, `input.repeat` times, each iteration in a turn of its
 * own when given `turns` (else all under the run's checkout lease, held throughout), and keeps
 * their passes: with turns, only on the one tree they all played, as the lease may be set down
 * before each. The private project is built in the first turn, and again in one that finds the tree
 * moved.
 * @param ctx - The operation's context.
 * @param input - The input.
 * @param scenarioPlay - The scenario play.
 * @param scenarioPlay.plans - The plans.
 * @param scenarioPlay.reuse - The reuse.
 * @param scenarioPlay.network - The network.
 * @param scenarioPlay.stems - The stems.
 * @param turns - The turns.
 * @returns The played.
 */
export async function playScenarios(
  ctx: Context,
  input: ScenarioInput,
  { plans, reuse, network, stems }: ScenarioPlay,
  turns?: IterationTurns,
): Promise<Played> {
  const reused = plans.flatMap((plan) => reuse.reused.get(plan.name) ?? [])
  if (reuse.play.length === 0) return { runs: [], reused }
  // Without turns the lease is never set down, so one import serves every play.
  const importCache = turns === undefined ? await ensureImportCache(ctx) : null
  // The private project, and the import the run reports: its first.
  const site: { project?: string | undefined; importCache: ImportCacheReport | null } = {
    importCache,
  }
  const turn: IterationTurns['turn'] =
    turns?.turn ??
    ((plan, play) =>
      play(ctx, { plan, peaksGB: recentPeaks(ctx.ws, plan.name), moved: false, importCache: null }))
  const removeProject = () => {
    if (site.project !== undefined) rmSync(site.project, { recursive: true, force: true })
    site.project = undefined
  }
  const runs: ScenarioRun[] = []
  try {
    for (let i = 0; i < input.repeat; i++)
      for (const [index, plan] of reuse.play.entries()) {
        // oxlint-disable-next-line eslint/no-await-in-loop -- scenario runs play one at a time, in turn
        const played = await turn(plan, (turnCtx, now) => {
          site.importCache ??= now.importCache
          // The tree changed while the play waited for its turn: copy its imports and settings again.
          if (now.moved) removeProject()
          const project = (site.project ??= engineProject(turnCtx, 'scenario_project'))
          return scenarioIteration(turnCtx, input, {
            network,
            project,
            plan: sitedPlan(ctx, project, now.plan, {
              index,
              stem: stems.get(now.plan.name),
              repeat: i,
            }),
            i,
            peaksGB: now.peaksGB,
          })
        })
        // A recording is encoded after the play's turn, so the GPU goes to the next run meanwhile.
        // oxlint-disable-next-line eslint/no-await-in-loop -- scenario runs play one at a time, in turn
        const finished = await finishIteration(ctx, input, played)
        // oxlint-disable-next-line eslint/no-await-in-loop -- scenario runs play one at a time, in turn
        runs.push(await recorded(ctx, plan, played.granted, finished))
      }
  } finally {
    removeProject()
  }
  // A retry on this tree plays only what failed: keep's passes are the runs that passed.
  reuse.keep(runs, turns?.playedOn())
  return { runs, reused, importCache: site.importCache }
}
