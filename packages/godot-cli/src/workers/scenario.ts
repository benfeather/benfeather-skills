import { join } from 'node:path'

import {
  admit,
  atomicJson,
  readJson,
  runAdmitted,
  type ProcessResult,
  type Render,
} from '@benfeather-skills/engine-runtime'

import { config } from '../core/config.ts'
import { holderName, insideOf } from '../core/engine-admission.ts'
import { privateCommand } from '../core/environment.ts'
import { type Context, jobOf } from '../core/operations.ts'
import { scenarioWorker, type ScenarioWork } from '../scenario/copies.ts'
import { verdictOf } from '../verdict/verdict.ts'
import { runMemory, type RunMemory } from './run-memory.ts'
import { admissibleEngines } from './scenario-engines.ts'

export type { RunMemory } from './run-memory.ts'

/**
 * Starts this worker on the work record at `file`, in a namespace of its own, admitted as an engine
 * a copy (admissibleEngines), after the machine's GPU lease for a run drawn on the card (scenario
 * run's turn holds it, so a drawn copy inherits it): the job's side of a run. Its seconds are the
 * play's wall time, after those waits; its render, the mode it was granted.
 *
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
    const ran = await runAdmitted(held, [process.execPath, import.meta.filename, file], {
      cwd: ctx.ws.root,
      env: config(ctx.ws).engine.environment,
      signal: ctx.signal,
      usage: true,
      log: jobOf(ctx).log(label),
      // Its copies' cap (the host's startup, then the timeout), and time to settle.
      timeoutMs: (work.startup + work.timeout + 70) * 1000,
      maxOutput: 1000000,
      wrap: privateCommand,
    })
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

/**
 * Plays the work record at `file` and writes result.json beside it: the worker's side of a run.
 * Returns whether every copy passed and at least one of them checked something.
 */
export async function playWork(file: string, signal: AbortSignal): Promise<boolean> {
  const work = readJson<ScenarioWork>(file)
  try {
    const data = (await scenarioWorker(work, process.env, signal)) as {
      copies: { ok: boolean; checks?: number | null }[]
    }
    const cases = data.copies.map((copy, i) => ({ name: `copy ${i + 1}`, ok: copy.ok }))
    const passed = !('error' in data) && verdictOf({ noun: 'copy', cases }).outcome === 'passed'
    // A run whose copies all passed having checked nothing checked nothing: not a pass.
    const unchecked = passed && data.copies.every((copy) => (copy.checks ?? 0) === 0)
    const ok = passed && !unchecked
    atomicJson(join(work.directory, 'result.json'), {
      ok,
      ...data,
      ...(unchecked ? { error: 'no check ran in any copy.' } : {}),
    })
    return ok
  } catch (error) {
    atomicJson(join(work.directory, 'result.json'), { ok: false, error: String(error) })
    return false
  }
}

if (import.meta.main) {
  const file = process.argv[2]
  if (file === undefined || file === '') throw new Error('Scenario worker requires a work record.')
  const controller = new AbortController()
  for (const signal of ['SIGTERM', 'SIGINT'] as const)
    process.on(signal, () => {
      controller.abort()
    })
  process.exitCode = (await playWork(file, controller.signal)) ? 0 : 1
}
