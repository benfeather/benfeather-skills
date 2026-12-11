// Starting the scenario worker on a work record, admitted to the machine's engine pool: the job's
// side of a scenario run. The worker's own side is workers/scenario.ts, an entry point that nothing
// imports, so its bundle runs its main block.
import {
  admit,
  runAdmitted,
  type ProcessResult,
  type Render,
} from '@benfeather-skills/engine-runtime'

import { config } from '../core/config.ts'
import { holderName, insideOf } from '../core/engine-admission.ts'
import { privateCommand } from '../core/environment.ts'
import { type Context, jobOf } from '../core/operations.ts'
import { entryPointPath } from '../entry-point.ts'
import type { ScenarioWork } from '../scenario/copies.ts'
import { runMemory, type RunMemory } from './run-memory.ts'
import { admissibleEngines } from './scenario-engines.ts'

export type { RunMemory } from './run-memory.ts'

/**
 * Starts the scenario worker (workers/scenario.ts) on the work record at `file`, in a namespace of its own, admitted as an engine
 * a copy (admissibleEngines), after the machine's GPU lease for a run drawn on the card (scenario
 * run's turn holds it, so a drawn copy inherits it): the job's side of a run. Its seconds are the
 * play's wall time, after those waits; its render, the mode it was granted.
 *
 * @param ctx - The operation's context.
 * @param work - The work.
 * @param file - The file.
 * @param label - The label.
 * @returns What it gives.
 * @throws ToolError MEMORY_OVER_BUDGET for copies that together claim more than the whole budget.
 */
export async function launchWork(
  ctx: Context,
  work: ScenarioWork,
  file: string,
  label: string,
): Promise<{
  result: ProcessResult
  note: string | undefined
  seconds: number
  render: Render
  memory: RunMemory | undefined
}> {
  const engines = admissibleEngines(ctx.ws, work)
  const run = {
    operation: holderName(ctx, 'scenario run'),
    render: work.render,
    engines,
    inside: insideOf(ctx),
  } as const
  let began = performance.now()
  // Its timeout starts once it is admitted.
  const { result, render } = await admit(ctx.ws, run, async (held) => {
    began = performance.now()
    const ran = await runAdmitted(
      held,
      [process.execPath, entryPointPath('workers/scenario'), file],
      {
        cwd: ctx.ws.root,
        env: config(ctx.ws).engine.environment,
        signal: ctx.signal,
        usage: true,
        log: jobOf(ctx).log(label),
        // Its copies' cap (the host's startup, then the timeout), and time to settle.
        timeoutMs: (work.startup + work.timeout + 70) * 1000,
        maxOutput: 1000000,
        wrap: privateCommand,
      },
    )
    return { result: ran, render: held.granted.render }
  })
  return {
    result,
    note: result.note,
    seconds: (performance.now() - began) / 1000,
    render,
    memory: runMemory(work, result, engines[0]?.memory.limitBytes),
  }
}
