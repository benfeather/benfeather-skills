// A run's declaration checked before admission takes anything: what no grant could make right.

import type { Scope } from './admission-scope.ts'
import type { Run } from './admission-types.ts'
import { refusalError } from './refusal.ts'

/** The INVALID_ARGUMENT of a run whose declaration admission refuses. */
function invalid(run: Run, refused: string, why: string, instead: string) {
  return refusalError('INVALID_ARGUMENT', `${run.operation} ${why}. ${instead}`, {
    refused,
    heldBy: [],
    instead,
  })
}

/**
 * Checks `run` in `scope`: each engine claims a whole number of bytes, at least one; only a run
 * drawn on the GPU is timed; and a run that reads the import holds the checkout lease, its caller's
 * or its enclosing admission's.
 *
 * @throws ToolError INVALID_ARGUMENT naming the field to change.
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
      "Give each engine the claim its process is expected to reach (godot-dev's engine.headlessClaimGB, or its limit).",
    )
  if (run.timed === true && run.render !== 'gpu')
    throw invalid(
      run,
      `a timed run rendered ${run.render ?? 'headless'}`,
      'is timed but does not draw on the GPU, and only a GPU run takes the card alone',
      'Admit it with render gpu, or untimed.',
    )
  if (run.readsImport && scope.parent?.lease !== true && scope.caller.checkout === undefined)
    throw invalid(
      run,
      'a run reading the import without the checkout lease',
      'reads the import cache, but neither its caller nor the admission it runs inside holds the checkout lease',
      "Admit it from an operation that holds the checkout lease (an exclusive godot-dev operation), inside an admission that reads the import, or with readsImport false when it doesn't.",
    )
}
