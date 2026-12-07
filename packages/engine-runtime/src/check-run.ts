// A run's declaration checked before admission takes anything: what no grant could make right.

import type { Scope } from './admission-scope.ts'
import type { Run } from './admission-types.ts'
import { refusalError } from './refusal.ts'

/**
 * The INVALID_ARGUMENT of a run whose declaration admission refuses.
 * @param run - The run refused.
 * @param refused - What admission refused.
 * @param why - Why.
 * @param instead - What to do instead.
 * @returns INVALID_ARGUMENT.
 */
function invalid(run: Run, refused: string, why: string, instead: string) {
  return refusalError('INVALID_ARGUMENT', `${run.operation} ${why}. ${instead}`, {
    refused,
    heldBy: [],
    instead,
  })
}

/**
 * Checks `run` in `scope`: each engine claims a whole number of bytes, at least one; only a run
 * drawn on the GPU is timed; and a run whose caller inherits a checkout lease runs inside a live
 * admission that holds it, unless it is a started process, which outlives the call and so no lease
 * covers it.
 *
 * @throws ToolError INVALID_ARGUMENT naming the field to change.
 * @param run - The run's declaration.
 * @param scope - Its caller, and what encloses it.
 */
export function checkRun(run: Run, scope: Scope): void {
  const bad = run.engines.find(
    ({ memory }) => !Number.isSafeInteger(memory.claimBytes) || memory.claimBytes < 1,
  )
  if (bad !== undefined)
    throw invalid(
      run,
      `an engine claiming ${String(bad.memory.claimBytes)} bytes of engine memory`,
      'declares an engine that claims no whole number of bytes of engine memory, but every engine process claims at least one',
      "Give each engine the claim its process is expected to reach (its tool's claim setting, or its limit).",
    )
  if (run.timed === true && run.render !== 'gpu')
    throw invalid(
      run,
      `a timed run rendered ${run.render ?? 'headless'}`,
      'is timed but does not draw on the GPU, and only a GPU run takes the card alone',
      'Admit it with render gpu, or untimed.',
    )
  if (
    scope.caller.inheritsLease === true &&
    run.holder !== 'started' &&
    scope.parent?.lease !== true
  )
    throw invalid(
      run,
      'a run under an inherited checkout lease that no live admission holds',
      'runs under the checkout lease a parent process handed down, but the admission that held it has ended, so the lease no longer covers it',
      'Run it again from an operation that holds the checkout lease, or on its own so it takes the lease itself.',
    )
}
