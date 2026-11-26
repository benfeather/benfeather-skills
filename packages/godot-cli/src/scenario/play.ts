import { rmSync } from 'node:fs'

import { ToolError } from 'dev-runtime'

import type { Context } from '../core/operations.ts'
import {
  engineProject,
  importCacheNote,
  ensureImportCache,
  type ImportCacheReport,
} from '../engine/godot.ts'
import { requireVerdict, verdictData } from '../verdict/verdict.ts'
import {
  finishIteration,
  scenarioIteration,
  type ScenarioRun,
  type ScenarioTurn,
} from './iteration.ts'
import { runRender, type Plan, type ScenarioInput } from './plan.ts'
import { recentPeaks, recordPlayTime } from './play-times.ts'
import { passedRun, runCase, type ScenarioResults } from './report.ts'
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

/** A play's plan as its turn found the tree, and whether the tree moved since the project was built. */
export interface TurnPlan {
  readonly plan: Plan
  readonly moved: boolean
}

/**
 * The turns a run's plays take (turns.ts: a drawn one takes the GPU for itself): `turn` plays one
 * iteration in the context it gives, with its plan as it found the tree, and `playedOn` says what
 * they all played on, for the passes to keep.
 */
export interface IterationTurns {
  readonly turn: <T>(plan: Plan, play: (ctx: Context, now: TurnPlan) => Promise<T>) => Promise<T>
  readonly playedOn: () => PlayedOn
}

/**
 * `run`, its play time and memory recorded in the history when its scenario is registered
 * (play-times.ts).
 */
async function recorded(
  ctx: Context,
  input: ScenarioInput,
  plan: Plan,
  run: ScenarioRun,
): Promise<ScenarioRun> {
  if (plan.unregistered !== true && run.seconds !== undefined)
    await recordPlayTime(ctx.ws, {
      name: plan.name,
      render: runRender(input, plan),
      seconds: run.seconds,
      ...run.memory,
      ok: run.ok,
      at: new Date().toISOString(),
    })
  return run
}

/**
 * Plays the scenarios `reuse` leaves to play, `input.repeat` times, each iteration in a turn of its
 * own when given `turns` (else all in the run's), and keeps their passes: with turns, only on the
 * one tree they all played, as the checkout lease is set down between them. A turn that finds the
 * tree moved rebuilds the private project before its play.
 */
export async function playScenarios(
  ctx: Context,
  input: ScenarioInput,
  { plans, reuse, network, stems }: ScenarioPlay,
  turns?: IterationTurns,
): Promise<Played> {
  const reused = plans.flatMap((plan) => reuse.reused.get(plan.name) ?? [])
  if (reuse.play.length === 0) return { runs: [], reused }
  const importCache = await ensureImportCache(ctx)
  const turn = turns?.turn ?? ((plan, play) => play(ctx, { plan, moved: false }))
  // The run's private project: a turn that finds the tree moved builds it again.
  const site = { project: engineProject(ctx, 'scenario_project') }
  const runs: ScenarioRun[] = []
  try {
    for (let i = 0; i < input.repeat; i++)
      for (const [index, plan] of reuse.play.entries()) {
        const played = await turn(plan, (turnCtx, now) => {
          // The tree changed while the play waited for its turn: copy its imports and settings again.
          if (now.moved) {
            rmSync(site.project, { recursive: true, force: true })
            site.project = engineProject(turnCtx, 'scenario_project')
          }
          return scenarioIteration(turnCtx, input, {
            network,
            project: site.project,
            plan: sitedPlan(ctx, site.project, now.plan, {
              index,
              stem: stems.get(now.plan.name),
              repeat: i,
            }),
            i,
            peaksGB: recentPeaks(ctx.ws, now.plan.name),
          })
        })
        // A recording is encoded after the play's turn, so the GPU goes to the next run meanwhile.
        runs.push(await recorded(ctx, input, plan, await finishIteration(ctx, input, played)))
      }
  } finally {
    rmSync(site.project, { recursive: true, force: true })
  }
  // A retry on this tree plays only what failed: keep's passes are the runs that passed.
  reuse.keep(runs, turns?.playedOn())
  return { runs, reused, importCache }
}

/** `error` with the import the run ran first named after its message, when it ran one. */
function withImportNote(error: unknown, importCache: ImportCacheReport | null): unknown {
  const note = importCacheNote(importCache)
  if (!(error instanceof ToolError) || note === '') return error
  return new ToolError(error.code, `${error.message}${note}`, error.details, { cause: error })
}

/**
 * What a scenario run returns of what it played: its verdict over every run, reused ones included,
 * with each passed run (passedRun). Nothing played stands only for `nothingToRun`, the reason a
 * selection by change reached no scenario.
 *
 * @throws SCENARIOS_FAILED carrying the verdict, for a failed run or one that played nothing it was
 *   named
 */
export function judgedPlay(played: Played, nothingToRun?: string): ScenarioResults {
  const all = [...played.reused, ...played.runs]
  const cases = all.map((run) => runCase(run))
  try {
    const run = {
      noun: 'scenario run',
      cases,
      ...(nothingToRun === undefined ? {} : { nothingToRun }),
    }
    const verdict = requireVerdict(run, 'SCENARIOS_FAILED')
    return {
      ...verdictData(verdict, cases),
      runs: [...played.reused, ...played.runs.map((r) => passedRun(r))],
      ...(played.importCache ? { importCache: played.importCache } : {}),
    }
  } catch (error) {
    throw withImportNote(error, played.importCache ?? null)
  }
}
