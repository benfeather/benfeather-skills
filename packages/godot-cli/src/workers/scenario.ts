import { join } from 'node:path'

import {
  admit,
  atomicJson,
  type Engine,
  gigabytes,
  readJson,
  runAdmitted,
  type ProcessResult,
  type Render,
} from 'dev-runtime'

import { config } from '../core/config.ts'
import { holderName, insideOf, readsImport } from '../core/engine-admission.ts'
import { type ClaimBasis, engineClaims, refuseOversizeClaim } from '../core/engine-limits.ts'
import { privateCommand } from '../core/environment.ts'
import { godotArgs } from '../core/godot-args.ts'
import { type Context, jobOf } from '../core/operations.ts'
import { copyRender, scenarioWorker, type ScenarioWork } from '../scenario/copies.ts'
import { copyRoles } from '../scenario/plan.ts'
import { verdictOf } from '../verdict/verdict.ts'

/**
 * How many slots of a copy drawn in software takes: llvmpipe spreads each frame over several cores,
 * so two such copies counted as one slot each starve under other checkouts' load.
 */
const softwareCopySlots = 2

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
): readonly ClaimBasis[] {
  return copyRoles(work.recipe).map((role) => {
    const render = copyRender(work, role)
    const peakGB = work.peaksGB?.[render]
    if (peakGB !== undefined) return { peakGB }
    return render === 'headless' ? 'headless' : 'drawn'
  })
}

/**
 * The engines of a run, one a copy, as admission declares them: each held to the per-process limit
 * (its recipe's memoryGB, when it says) and claiming its recent peak drawn its way, else that way's
 * default; a copy drawn in software takes softwareCopySlots engine slots.
 */
export function scenarioEngines(
  ws: Parameters<typeof engineClaims>[0],
  work: Parameters<typeof scenarioClaims>[0] & Readonly<{ recipe: ScenarioWork['recipe'] }>,
): Engine[] {
  const roles = copyRoles(work.recipe)
  const engines = engineClaims(ws, roles.length, {
    recipe: work.recipe,
    claim: scenarioClaims(work),
  })
  return engines.map((engine, index) =>
    copyRender(work, roles[index] ?? 'host') === 'software'
      ? { ...engine, slots: softwareCopySlots }
      : engine,
  )
}

/**
 * What a run's memory came to: the most one of its processes held resident (its biggest copy's, as
 * a copy is the most any of them holds; a mixed play's drawn host's), the most one of its headless
 * copies held when its host drew (a mixed play, whose clients claim their own way's peak), and the
 * per-process limit it ran under.
 */
export interface RunMemory {
  readonly peakGB: number
  readonly headlessPeakGB?: number
  readonly limitGB: number
}

/**
 * What a mixed run's Godot copies held at most, apart by how they drew: its drawn host's, and its
 * headless clients'. Undefined for a run whose copies all draw one way.
 */
export function mixedPeaks(
  work: Pick<ScenarioWork, 'render' | 'headlessClients'>,
  peaks: NonNullable<ProcessResult['usage']>['processPeaks'],
): Readonly<{ drawn: number | undefined; headless: number | undefined }> | undefined {
  if (work.render === 'headless' || work.headlessClients !== true) return undefined
  const most = (headless: boolean) => {
    const held = peaks
      .filter(({ command }) => command.includes('--path'))
      .filter(({ command }) => godotArgs(command.slice(1)).headless === headless)
      .map(({ peakBytes }) => peakBytes)
    return held.length === 0 ? undefined : Math.max(...held)
  }
  return { drawn: most(false), headless: most(true) }
}

/** What `result` measured of the run's memory, under `limitBytes` a process. */
function runMemory(
  work: ScenarioWork,
  result: ProcessResult,
  limitBytes: number | undefined,
): RunMemory | undefined {
  const usage = result.usage
  if (usage === undefined || limitBytes === undefined) return undefined
  const mixed = mixedPeaks(work, usage.processPeaks)
  return {
    peakGB: gigabytes(mixed?.drawn ?? usage.peakProcessBytes),
    ...(mixed?.headless === undefined ? {} : { headlessPeakGB: gigabytes(mixed.headless) }),
    limitGB: gigabytes(limitBytes),
  }
}

/**
 * Starts this worker on the work record at `file`, in a namespace of its own, admitted as an engine
 * a copy (scenarioEngines), after the machine's GPU lease for a run drawn on the card (scenario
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
  const engines = scenarioEngines(ctx.ws, work)
  refuseOversizeClaim(engines, { headlessClients: work.headlessClients === true })
  const run = {
    operation: holderName(ctx, 'scenario run'),
    render: work.render,
    engines,
    readsImport: readsImport(ctx),
    queue: 'wait',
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
      timeoutMs: (work.timeout + 70) * 1000,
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
