// One headless Blender run under the machine's controls, admitted as one engine: the GPU lease
// first when it draws on the card, the memory floor's bounded wait, a slot of the repository's
// engine pool, then its memory claim, the recent peak of runs like it (peaks.ts); then Blender in
// a memory-capped systemd scope with the watchdog measuring it, its math libraries on one thread.

import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

import {
  admit,
  gigabytes,
  runAdmitted,
  ToolError,
  type Machine,
  type ProcessResult,
  type Run,
  type Workspace,
} from '@benfeather-skills/engine-runtime'

import { blenderCommand, locateBlender, tooOldRefusal, type ScriptRun } from './blender.ts'
import { blenderCaller, blenderEngine, threadEnv } from './limits.ts'
import { learnedPeak, recentPeakGB, recordPeak } from './peaks.ts'

/** A run to make: what it is for messages, its script, and whether it draws on the GPU. */
export interface RunRequest extends ScriptRun {
  /** Blender-cli's subcommand: `run`, or a check such as `audit`. */
  readonly operation: string
  /** Whether it renders or bakes on the GPU, so takes the GPU lease. */
  readonly gpu: boolean
  readonly timeoutMs: number
  /** The arguments as the caller gave them, where the script gets them in another form. */
  readonly given?: readonly string[]
  /** The error code of a run that exits non-zero: BLENDER_FAILED, or CHECK_FAILED for a check. */
  readonly failure: string
}

/** Where a run happens: its checkout, folder, environment, cancellation, log and machine. */
export interface RunContext {
  readonly ws: Workspace
  readonly cwd: string
  readonly env: Readonly<Record<string, string | undefined>>
  readonly signal: AbortSignal
  readonly log: string
  /** The machine it is admitted on: this one unless given. */
  readonly machine?: Machine
}

/** What a run did: its exit, time, output and log, peak memory, and its use of the GPU. */
export interface RunReport {
  readonly operation: string
  readonly script: string
  readonly args: readonly string[]
  readonly exitCode: number
  readonly seconds: number
  readonly timedOut: boolean
  readonly peakMemoryGB: number | null
  /** Whether it held the GPU lease, and whether it was seen with a GPU device open. */
  readonly gpu: { readonly lease: boolean; readonly used: boolean }
  readonly slotWaitMs: number
  readonly log: string
  readonly output: string
  /** Present, and true, only when `output` is the tail of a longer output; its log holds it whole. */
  readonly truncated?: true
  readonly note?: string
}

/**
 * The report of a finished run, with a note when its memory claim was capped to the budget or it
 * drew on the GPU without the lease.
 * @param request - The run.
 * @param result - How its process ended, and what it held.
 * @param seconds - How long it took.
 * @param log - Its log.
 * @returns The report.
 */
export function runReport(
  request: Readonly<RunRequest>,
  result: Readonly<ProcessResult>,
  seconds: number,
  log: string,
): RunReport {
  const used = result.usage?.gpuSeen ?? false
  const peak = result.usage?.peakMemoryBytes
  const notes = [
    ...(result.note === undefined ? [] : [result.note]),
    ...(used && !request.gpu
      ? [
          'It opened the GPU without the GPU lease: give run --gpu so it waits its turn for the card.',
        ]
      : []),
  ]
  return {
    operation: request.operation,
    script: request.script,
    args: request.given ?? request.args,
    exitCode: result.exitCode,
    seconds,
    timedOut: result.timedOut,
    peakMemoryGB: peak === undefined ? null : gigabytes(peak),
    gpu: { lease: request.gpu, used },
    slotWaitMs: result.slotWaitMs ?? 0,
    log,
    output: result.output,
    ...(result.truncated ? { truncated: result.truncated } : {}),
    ...(notes.length > 0 ? { note: notes.join(' ') } : {}),
  }
}

/**
 * Runs `request` in headless Blender, admitted as one headless engine: the GPU lease when it draws
 * on the card, a slot of the repository's pool and its memory claim, its memory capped. A run that
 * exits non-zero or times out fails with its report as details.
 *
 * @throws ToolError as admit refuses (RESOURCE_BUSY, LOW_MEMORY, GPU_NOT_INHERITED and the rest);
 *   PROCESS_TIMEOUT; `request.failure` for a non-zero exit.
 * @param ctx - The run's session, checkout, log and signal.
 * @param request - The run.
 * @returns The run's report.
 */
export async function runBlender(
  ctx: Readonly<RunContext>,
  request: Readonly<RunRequest>,
): Promise<RunReport> {
  const blender = locateBlender(ctx.env)
  const env = threadEnv(ctx.env)
  mkdirSync(dirname(ctx.log), { recursive: true })
  const operation = `blender-cli ${request.operation}`
  const caller = blenderCaller({ env, signal: ctx.signal, machine: ctx.machine })
  const admission: Run & Readonly<{ holder?: undefined }> = {
    operation,
    render: request.gpu ? 'gpu' : 'headless',
    engines: [blenderEngine(ctx.env, recentPeakGB(ctx.ws, request))],
    inside: caller,
  }
  // Its time counts from Blender's start, not from its turn in the queues.
  let started = Date.now()
  const result = await admit(ctx.ws, admission, (held) => {
    started = Date.now()
    return runAdmitted(held, blenderCommand(blender, request), {
      cwd: ctx.cwd,
      signal: ctx.signal,
      log: ctx.log,
      timeoutMs: request.timeoutMs,
      maxOutput: 200_000,
      usage: true,
    })
  })
  const peak = learnedPeak(result)
  if (peak !== undefined) recordPeak(ctx.ws, request, peak)
  const done = runReport(request, result, Math.round((Date.now() - started) / 100) / 10, ctx.log)
  if (result.timedOut)
    throw new ToolError('PROCESS_TIMEOUT', `Blender ran past ${request.timeoutMs / 1000} s.`, done)
  if (result.exitCode !== 0)
    throw (
      tooOldRefusal(blender, result.output) ??
      new ToolError(request.failure, `Blender exited ${result.exitCode}.`, done)
    )
  return done
}
