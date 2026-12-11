// A step runner's steps as the verdict module reads them, a case a step, and
// the refusal of a run whose steps only gave up on the machine.

import { ToolError } from '@benfeather-skills/engine-runtime'
import { z } from 'zod'

import { present } from '../core/narrow.ts'
import { isSteps, renderError, renderSteps } from '../core/render.ts'
import { verdictLine } from '../verdict/verdict-line.ts'
import {
  requireVerdict,
  verdictData,
  verdictOf,
  type Case,
  type Run,
  type VerdictData,
} from '../verdict/verdict.ts'

/** One step's result: its pass and data, or its error. */
export type StepResult = {
  step: string
  ok: boolean
  /** How long it took, in seconds. */
  seconds: number
  data?: unknown
  error?: unknown
}

/**
 * A failed step's case: its error's first line as the point, the rest of it as its text.
 * @param result - The result.
 * @returns A failed step's case.
 */
function failedStep(result: Readonly<StepResult>): Case {
  const [first, ...rest] = renderError(result.error).split('\n')
  const point = present(first, "a step's error line")
  const text = rest.join('\n').trim()
  return {
    name: result.step,
    ok: false,
    seconds: result.seconds,
    failure: { point, ...(text === '' ? {} : { text }) },
  }
}

/**
 * Each step a case, passed or failed with its error.
 * @param results - The results.
 * @returns Each step a case, passed or failed with its error.
 */
export function stepsRun(results: readonly Readonly<StepResult>[]): Run {
  return {
    noun: 'step',
    cases: results.map((r): Case =>
      r.ok ? { name: r.step, ok: true, seconds: r.seconds } : failedStep(r),
    ),
  }
}

/**
 * What the steps carry of their verdict (verdictData), passed or failed alike.
 * @param results - The results.
 * @returns What the steps carry of their verdict.
 */
export function stepsVerdict(results: readonly Readonly<StepResult>[]): VerdictData {
  const run = stepsRun(results)
  return verdictData(verdictOf(run), run.cases)
}

/**
 * What a run of steps carries of its verdict when every step passed, else `code`: its message the
 * verdict's text, each failed step with its error, and its details the verdict beside every step's
 * result (`steps`).
 *
 * @param results - The results.
 * @param code - The code.
 * @returns What a run of steps carries of its verdict when every step passed, else `code`.
 * @throws ToolError `code` when a step failed, or none ran
 */
export function requireSteps(results: readonly Readonly<StepResult>[], code: string): VerdictData {
  const run = stepsRun(results)
  const verdict = requireVerdict(run, code, { details: { steps: results } })
  return verdictData(verdict, run.cases)
}

/**
 * A pass of steps as text: each step's line, then the verdict's.
 * @param data - The data.
 * @returns A pass of steps as text.
 */
export function stepsText(data: unknown): string {
  const steps = z.object({ steps: z.unknown() }).safeParse(data).data?.steps
  const line = verdictLine({ ok: true, data, error: null }) ?? ''
  return [isSteps(steps) ? renderSteps(steps) : '', line].filter((part) => part !== '').join('\n')
}

/**
 * A step's kept error, when it reached no verdict on the machine as it was: a retryable one.
 * @param result - The result.
 * @returns A step's kept error, when it reached no verdict on the machine as it was.
 */
const busyError = (
  result: Readonly<StepResult>,
): { code: string; message: string; details: unknown } | undefined => {
  const error = result.error
  if (result.ok || typeof error !== 'object' || error === null) return undefined
  const { code, message, details, retryable } = error as {
    code?: unknown
    message?: unknown
    details?: unknown
    retryable?: unknown
  }
  return retryable === true && typeof code === 'string' && typeof message === 'string'
    ? { code, message, details }
    : undefined
}

/**
 * Fails with the first such step's code (RESOURCE_BUSY, LOW_MEMORY), retryable, when every failed
 * step reached no verdict on the machine as it was (gave up waiting for a lease, slots or memory):
 * the gate is busy rather than failed. Its details are that step's (its holders, the memory) with
 * the steps' verdict and every step's result; a step that failed outright makes it VERIFY_FAILED.
 * @param results - The results.
 */
export function throwIfOnlyBusy(results: readonly Readonly<StepResult>[]): void {
  const failures = results.filter((r) => !r.ok)
  const busy = failures.map((r) => busyError(r)).filter((b) => b !== undefined)
  const [first] = busy
  if (first === undefined || busy.length < failures.length) return
  const details = typeof first.details === 'object' && first.details !== null ? first.details : {}
  throw new ToolError(
    first.code,
    `No verdict was reached: ${failures.map((r) => r.step).join(', ')} gave up on the machine. ${first.message}`,
    { ...details, ...stepsVerdict(results), steps: results },
    { retryable: true },
  )
}
