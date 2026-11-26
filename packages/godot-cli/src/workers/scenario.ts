import { join } from 'node:path'

import { atomicJson, gigabytes, readJson, run, type ProcessResult, withGpu } from 'dev-runtime'

import { config } from '../core/config.ts'
import {
  engineMemory,
  type MemoryClaim,
  refuseOversizeClaim,
  withEngineSlots,
} from '../core/engine-limits.ts'
import { privateCommand } from '../core/environment.ts'
import { type Context, jobOf } from '../core/operations.ts'
import { copyRender, scenarioWorker, type ScenarioWork } from '../scenario/copies.ts'
import { copyRoles } from '../scenario/plan.ts'
import { verdictOf } from '../verdict/verdict.ts'

/**
 * How many slots of a copy drawn in software takes: llvmpipe spreads each frame over several cores,
 * so two such copies counted as one slot each starve under other checkouts' load.
 */
const softwareCopySlots = 2

/** How many Godot copies a run plays: the host, and its early peers and client unless alone. */
const copyCount = (recipe: Readonly<Pick<ScenarioWork['recipe'], 'alone' | 'early'>>) =>
  recipe.alone ? 1 : recipe.early + 2

/**
 * How many slots of the machine's Godot pool a run takes: one a copy (the host, and its early peers
 * and client unless alone), two a copy drawn in software (the host alone with headlessClients).
 */
export function runSlots(
  recipe: Readonly<Pick<ScenarioWork['recipe'], 'alone' | 'early'>>,
  render: ScenarioWork['render'],
  headlessClients = false,
): number {
  const copies = copyCount(recipe)
  if (render !== 'software') return copies
  return copies + (headlessClients ? 1 : copies) * (softwareCopySlots - 1)
}

/**
 * What each copy of a run claims of the machine's engine memory, by the way it draws (a client of a
 * headlessClients run headless, its host as the run draws): the scenario's recent peak drawn that
 * way, else what a headless or drawn copy may hold.
 */
export function scenarioClaims(
  work: Readonly<
    Pick<ScenarioWork, 'render' | 'headlessClients' | 'peaksGB'> & {
      recipe: Readonly<Pick<ScenarioWork['recipe'], 'alone' | 'early'>>
    }
  >,
): readonly MemoryClaim[] {
  return copyRoles(work.recipe).map((role) => {
    const render = copyRender(work, role)
    const peakGB = work.peaksGB?.[render]
    if (peakGB !== undefined) return { peakGB }
    return render === 'headless' ? 'headless' : 'drawn'
  })
}

/**
 * What a run's memory came to: the most one of its processes held resident (its biggest copy's, as
 * a copy is the most any of them holds), and the per-process limit it ran under.
 */
export interface RunMemory {
  readonly peakGB: number
  readonly limitGB: number
}

/**
 * Starts this worker on the work record at `file`, in a namespace of its own and on a slot of the
 * machine's pool for each copy (runSlots), after the machine's GPU lease for a run drawn on the
 * card: the job's side of a run. Its seconds are the play's wall time, after those waits.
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
  memory: RunMemory | undefined
}> {
  let note: string | undefined
  let began = performance.now()
  // Each copy is held to the per-process limit (its recipe's memoryGB, when it says), and the run to
  // that times its copies. Each claims its recent peak drawn its way, else that way's default.
  const memory = engineMemory(ctx.ws, copyCount(work.recipe), {
    recipe: work.recipe,
    claim: scenarioClaims(work),
  })
  refuseOversizeClaim(memory, {
    copies: copyCount(work.recipe),
    headlessClients: work.headlessClients === true,
  })
  // The lease and the slots are taken before the run's timeout starts; scenario run took its GPU
  // turn for the play (withGpuTurn), so a drawn copy inherits the lease through ctx.env.
  const result = await withGpu(ctx.ws, work.render, ctx, (gpuEnv) =>
    withEngineSlots(
      ctx.ws,
      runSlots(work.recipe, work.render, work.headlessClients),
      { ...ctx, env: gpuEnv, memory },
      (env, grant) => {
        note = grant.note
        began = performance.now()
        const runEnv = { ...env, ...config(ctx.ws).engine.environment }
        return run(privateCommand([process.execPath, import.meta.filename, file], memory, runEnv), {
          cwd: ctx.ws.root,
          env: runEnv,
          signal: ctx.signal,
          ...(memory ? { memory, usage: true } : {}),
          log: jobOf(ctx).log(label),
          timeoutMs: (work.timeout + 70) * 1000,
          maxOutput: 1000000,
        })
      },
    ),
  )
  const peak = result.usage?.peakProcessBytes
  return {
    result,
    note,
    seconds: (performance.now() - began) / 1000,
    memory:
      memory === undefined || peak === undefined
        ? undefined
        : { peakGB: gigabytes(peak), limitGB: gigabytes(memory.processBytes) },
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
    // A run whose copies all passed having checked nothing checked nothing: not a pass (ADR 0001).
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
