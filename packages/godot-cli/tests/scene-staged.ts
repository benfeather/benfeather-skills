// A stage run as a scene command's runner leaves it, for tests of what the commands make of one.
import type { ProcessResult } from 'dev-runtime'

import type { Staged } from '../src/operations/scene-stage.ts'

/** A stage run that ended as given: by default Godot exited 0 and the runner wrote outcome. */
export function staged(
  outcome: Readonly<Record<string, unknown>>,
  result: Partial<ProcessResult> = {},
): Staged {
  return {
    result: { command: [], exitCode: 0, output: '', timedOut: false, log: null, ...result },
    outcome,
    render: 'software',
    importCache: null,
  }
}
