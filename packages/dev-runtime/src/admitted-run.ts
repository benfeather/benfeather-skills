// The process spawner for admitted launches: it takes the Admission, so an engine process started
// outside one does not type-check, and its processes inherit what that admission holds.

import { admissionVariable } from './admission-record.ts'
import type { Admission, Env } from './admission-types.ts'
import { run, type ProcessOptions, type ProcessResult } from './process.ts'

/** What an admitted run takes beside its admission: run's options, with environment extra to it. */
export type AdmittedOptions = Omit<ProcessOptions, 'env'> & Readonly<{ env?: Env | undefined }>

/**
 * Runs `command` as `run` does, in `held`'s environment with `options.env` on top, its admission
 * kept, so the processes it starts admit inside `held` and take only what it lacks.
 *
 * @throws ToolError as `run` does.
 */
export function runAdmitted(
  held: Admission,
  command: readonly string[],
  options: AdmittedOptions,
): Promise<ProcessResult> {
  const env = { ...held.env, ...options.env, [admissionVariable]: held.env[admissionVariable] }
  return run(command, { ...options, env })
}
