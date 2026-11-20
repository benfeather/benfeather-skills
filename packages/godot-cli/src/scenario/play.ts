import { rmSync } from 'node:fs'

import { ToolError } from 'dev-runtime'

import type { Context } from '../core/operations.ts'
import { engineProject, importCacheNote, ensureImportCache } from '../engine/godot.ts'
import { scenarioIteration, type ScenarioRun, type ScenarioTurn } from './iteration.ts'
import { visibleDriver, type Plan, type ScenarioInput } from './plan.ts'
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

/** Plays the scenarios `reuse` leaves to play, `input.repeat` times, and keeps their passes. */
export async function playScenarios(
  ctx: Context,
  input: ScenarioInput,
  { plans, reuse, network, stems }: ScenarioPlay,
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
          await scenarioIteration(ctx, input, {
            network,
            project,
            plan: scopeShotFolder(ctx.ws, plan, stems.get(plan.name), i),
            i,
          }),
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
  reuse.keep(runs)
  return {
    runs: [...reuse.reused.values(), ...runs.map((r) => passedRun(r))],
    ...(importCache ? { importCache } : {}),
  } satisfies ScenarioResults
}
