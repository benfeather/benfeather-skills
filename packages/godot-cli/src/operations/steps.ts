import { ToolError } from '../core/context.ts'
import { present } from '../core/narrow.ts'
import type { Context, Result } from '../core/operations.ts'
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
            ? { code: error.code, message: error.message, details: error.details }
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
