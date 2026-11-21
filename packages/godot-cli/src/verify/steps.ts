import { type Result, ToolError } from 'dev-runtime'

import { present } from '../core/narrow.ts'
import type { Context } from '../core/operations.ts'
import { isSteps, tallyLine } from '../core/render.ts'

export interface StepResult {
  step: string
  ok: boolean
  /** How long it took, in seconds. */
  seconds: number
  data?: unknown
  error?: unknown
}
/** Runs a named step, keeping its result or error; whether it passed. */
export type StepRunner = (name: string, action: () => unknown) => Promise<boolean>

const secondsSince = (start: number) => Math.round((performance.now() - start) / 100) / 10

/** A step runner that hands each step's result to `keep`. */
function stepInto(
  ctx: Pick<Context, 'signal'>,
  keep: (result: Readonly<StepResult>) => void,
): StepRunner {
  return async (name, action) => {
    ctx.signal.throwIfAborted()
    const start = performance.now()
    try {
      const data = await action()
      keep({ step: name, ok: true, seconds: secondsSince(start), data })
      return true
    } catch (error) {
      keep({
        step: name,
        ok: false,
        seconds: secondsSince(start),
        error:
          error instanceof ToolError
            ? {
                code: error.code,
                message: error.message,
                details: error.details,
                retryable: error.retryable,
              }
            : String(error),
      })
      return false
    }
  }
}

/**
 * Runs named steps in order, keeping each one's result or error, so one failure stops none of the
 * rest; `failed` throws one error listing every step, which renders as one line a step. `together`
 * runs independent branches of steps at once and keeps their results in the branches' order, as if
 * each had run after the one before.
 */
export function stepRunner(ctx: Pick<Context, 'signal'>): {
  results: StepResult[]
  step: StepRunner
  together: (branches: readonly ((step: StepRunner) => Promise<void>)[]) => Promise<void>
  failed: (code: string) => void
} {
  const results: StepResult[] = []
  const step = stepInto(ctx, (result) => {
    results.push(result)
  })
  const together = async (branches: readonly ((step: StepRunner) => Promise<void>)[]) => {
    const kept = branches.map(() => [] as StepResult[])
    await Promise.all(
      branches.map((branch, i) =>
        branch(
          stepInto(ctx, (result) => {
            present(kept[i], 'a step list').push(result)
          }),
        ),
      ),
    )
    results.push(...kept.flat())
  }
  const failed = (code: string) => {
    if (results.some((r) => !r.ok))
      throw new ToolError(
        code,
        `Failed: ${results
          .filter((r) => !r.ok)
          .map((r) => r.step)
          .join(', ')}`,
        results,
      )
  }
  return { results, step, together, failed }
}

/** A step's kept error, when it reached no verdict on the machine as it was: a retryable one. */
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
 * every step's result; a step that failed outright makes it VERIFY_FAILED.
 */
export function throwIfOnlyBusy(results: readonly Readonly<StepResult>[]): void {
  const failures = results.filter((r) => !r.ok)
  const busy = failures.map((r) => busyError(r)).filter((b) => b !== undefined)
  const [first] = busy
  if (first === undefined || busy.length < failures.length) return
  const details = typeof first.details === 'object' && first.details !== null ? first.details : {}
  throw new ToolError(
    first.code,
    `verify reached no verdict: ${failures.map((r) => r.step).join(', ')} gave up on the machine. ${first.message}`,
    { ...details, steps: results },
    { retryable: true },
  )
}

/** An operation's result, as a tally reads it. */
export type ResultView = Readonly<Pick<Result, 'ok' | 'data'>> & {
  readonly error: Readonly<NonNullable<Result['error']>> | null
}

/** A step runner's verdicts, failures first: from a pass's steps, or its failure's details. */
export function stepsTally(result: ResultView): string | null {
  const data = result.data as { steps?: unknown } | null
  const steps = [data, data?.steps, result.error?.details].find((value) => isSteps(value))
  return isSteps(steps) && steps.length > 0
    ? tallyLine(
        'steps',
        steps.map((s) => ({ label: s.step, ok: s.ok })),
      )
    : null
}
