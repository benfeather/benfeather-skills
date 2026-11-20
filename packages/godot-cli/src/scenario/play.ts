import { rmSync } from 'node:fs'

import { ToolError } from 'dev-runtime'

import type { Context } from '../core/operations.ts'
import { engineProject, importCacheNote, ensureImportCache } from '../engine/godot.ts'
import { scenarioIteration, type ScenarioRun, type ScenarioTurn } from './iteration.ts'
import { runRender, visibleDriver, type Plan, type ScenarioInput } from './plan.ts'
import { recordPlayTime } from './play-times.ts'
import { failureSteps, passedRun, runLabel, type ScenarioResults } from './report.ts'
import type { ScenarioReuse } from './reuse.ts'
import { scopeShotFolder } from './shot-folder.ts'

/** What scenario run plays: its plans, which an earlier pass covers, its network and shot stems. */
export interface ScenarioPlay {
  readonly plans: readonly Plan[]
  readonly reuse: ScenarioReuse
  readonly network: ScenarioTurn['network']
  readonly stems: ReadonlyMap<string, string>
}

/**
 * Plays one iteration of `plan` in the context `play` is given: in a turn of its own (a drawn one
 * takes the GPU for itself alone), or in the run's, when one turn holds the GPU for all of them.
 */
export type IterationTurn = <T>(plan: Plan, play: (ctx: Context) => Promise<T>) => Promise<T>

/** `run`, its play time recorded in the history when its scenario is registered (play-times.ts). */
function recorded(ctx: Context, input: ScenarioInput, plan: Plan, run: ScenarioRun): ScenarioRun {
  if (plan.unregistered !== true && run.seconds !== undefined)
    recordPlayTime(ctx.ws, {
      name: plan.name,
      render: runRender(input, plan),
      seconds: run.seconds,
      ok: run.ok,
      at: new Date().toISOString(),
    })
  return run
}

/**
 * Plays the scenarios `reuse` leaves to play, `input.repeat` times, each iteration in a turn of its
 * own when given `turns` (else all in the run's), and keeps their passes: with turns, only on the
 * tree they began on, as the checkout lease is set down between them.
 */
export async function playScenarios(
  ctx: Context,
  input: ScenarioInput,
  { plans, reuse, network, stems }: ScenarioPlay,
  turns?: IterationTurn,
): Promise<ScenarioResults | { runs: ScenarioRun[] }> {
  if (reuse.play.length === 0)
    return { runs: plans.flatMap((plan) => reuse.reused.get(plan.name) ?? []) }
  const importCache = await ensureImportCache(ctx)
  const project = engineProject(ctx, 'scenario_project')
  const runs: ScenarioRun[] = []
  try {
    const visible = reuse.play.map((plan, i) => visibleDriver(ctx.ws.root, project, plan, i))
    for (let i = 0; i < input.repeat; i++)
      for (const plan of visible)
        runs.push(
          recorded(
            ctx,
            input,
            plan,
            await (turns ?? ((_plan, play) => play(ctx)))(plan, (turnCtx) =>
              scenarioIteration(turnCtx, input, {
                network,
                project,
                plan: scopeShotFolder(ctx.ws, plan, stems.get(plan.name), i),
                i,
              }),
            ),
          ),
        )
  } finally {
    rmSync(project, { recursive: true, force: true })
  }
  const failed = runs.filter((r) => !r.ok)
  if (failed.length > 0)
    throw new ToolError(
      'SCENARIOS_FAILED',
      `${failed.length} of ${runs.length} scenario runs failed: ${failed.map((r) => runLabel(r)).join(', ')}.${importCacheNote(importCache)}`,
      failureSteps(runs),
    )
  reuse.keep(runs, turns !== undefined)
  return {
    runs: [...reuse.reused.values(), ...runs.map((r) => passedRun(r))],
    ...(importCache ? { importCache } : {}),
  } satisfies ScenarioResults
}
