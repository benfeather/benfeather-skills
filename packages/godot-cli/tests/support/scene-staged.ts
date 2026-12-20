// A stage run as a scene command's runner leaves it, for tests of what the commands make of one.
import type { ProcessResult } from '@benfeather-skills/engine-runtime'

import type { KnownErrors } from '../../src/core/known-errors.ts'
import { engineErrorLines } from '../../src/engine/run-verdict.ts'
import type { Staged } from '../../src/scene/stage.ts'

/**
 * A stage run that ended as given: by default Godot exited 0, the runner wrote outcome and logged
 * errors fail it.
 * @param outcome - The outcome.
 * @param result - The result.
 * @param allowErrors - Whether allow errors.
 * @param knownErrors - The errors its project knows about.
 * @returns A stage run that ended as given.
 */
export function staged(
  outcome: Readonly<Record<string, unknown>>,
  result: Partial<ProcessResult> = {},
  allowErrors = false,
  knownErrors: KnownErrors = [],
): Staged {
  return {
    result: { command: [], exitCode: 0, output: '', timedOut: false, log: null, ...result },
    outcome,
    render: 'software',
    importCache: null,
    allowErrors,
    logged: engineErrorLines(result.output ?? '', knownErrors),
  }
}
