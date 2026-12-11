import { ToolError } from '@benfeather-skills/engine-runtime'

import { present } from '../core/narrow.ts'
import type { Context } from '../core/operations.ts'
import { carriedVerdict } from '../verdict/verdict-line.ts'
import type { VerdictData } from '../verdict/verdict.ts'
import { requireSteps, type StepResult, throwIfOnlyBusy } from './step-cases.ts'

/** Runs a named step, keeping its result or error; whether it passed. */
export type StepRunner = (name: string, action: () => unknown) => Promise<boolean>

const secondsSince = (start: number) => Math.round((performance.now() - start) / 100) / 10

/**
 * A step runner that hands each step's result to `keep`.
 * @param ctx - The operation's context.
 * @param keep - The keep.
 * @returns A step runner that hands each step's result to `keep`.
 */
function stepInto(
  ctx: Pick<Context, 'signal'>,
  keep: (result: Readonly<StepResult>) => void,
): StepRunner {
  return async (name, action) => {
    ctx.signal.throwIfAborted()
    const start = performance.now()
    try {
      const data = await action()
      const verdict = carriedVerdict(data)
      if (verdict?.outcome === 'failed') {
        // A step that returned its run's failed verdict rather than throwing it failed all the same.
        const error = {
          code: 'STEP_FAILED',
          message: verdict.line,
          details: data,
          retryable: false,
        }
        keep({ step: name, ok: false, seconds: secondsSince(start), error })
        return false
      }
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
 * rest; `judge` gives their verdict, or throws `code` for a failed step (requireSteps), or the
 * machine's code when every failed step only gave up on it (throwIfOnlyBusy). `together` runs
 * independent branches of steps at once and keeps their results in the branches' order, as if each
 * had run after the one before.
 * @param ctx - The operation's context.
 * @returns What it gives.
 */
export function stepRunner(ctx: Pick<Context, 'signal'>): {
  results: StepResult[]
  step: StepRunner
  together: (branches: readonly ((step: StepRunner) => Promise<void>)[]) => Promise<void>
  judge: (code: string, note?: string) => VerdictData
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
  const judge = (code: string) => {
    throwIfOnlyBusy(results)
    return requireSteps(results, code)
  }
  return { results, step, together, judge }
}
