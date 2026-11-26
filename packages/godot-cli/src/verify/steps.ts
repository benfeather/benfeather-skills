import { ToolError } from 'dev-runtime'

import { present } from '../core/narrow.ts'
import type { Context } from '../core/operations.ts'
import { carriedVerdict } from '../verdict/verdict-line.ts'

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
 * rest (requireSteps judges them). `together` runs independent branches of steps at once and keeps
 * their results in the branches' order, as if each had run after the one before.
 */
export function stepRunner(ctx: Pick<Context, 'signal'>): {
  results: StepResult[]
  step: StepRunner
  together: (branches: readonly ((step: StepRunner) => Promise<void>)[]) => Promise<void>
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
  return { results, step, together }
}
