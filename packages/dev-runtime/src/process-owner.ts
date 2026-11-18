// A run's ties to its job: the record of its process group and the job's cancellation.

import type { ChildProcess } from 'node:child_process'
import { join } from 'node:path'

import { jobSignal, jobVariable } from './jobs.ts'
import { atomicJson } from './json-file.ts'
import { processIdentity } from './process-identity.ts'
import type { ProcessOptions } from './process.ts'

/**
 * Records a detached child's process group in its job (`GODOT_DEV_JOB_DIR` in `env`), so the group
 * is reaped if the job's supervisor dies without stopping it. Returns the release to call once the
 * group is stopped. Use it for every detached child a job spawns without `run()`.
 */
export function ownProcess(
  child: ChildProcess,
  env: Readonly<Record<string, string | undefined>> | undefined,
  command: readonly string[] = [],
): () => void {
  const jobDir = env?.[jobVariable]
  const pid = child.pid ?? 0
  const ownership =
    jobDir !== undefined && jobDir !== '' && pid !== 0
      ? join(jobDir, 'children', `${pid}.json`)
      : undefined
  const childRecord = {
    pid: child.pid,
    // Detached children lead their own group, which holds every descendant that stays in it.
    pgid: child.pid,
    identity: pid === 0 ? '' : processIdentity(pid),
    active: true,
    command,
  }
  if (ownership !== undefined) atomicJson(ownership, childRecord)
  return () => {
    if (ownership !== undefined) atomicJson(ownership, { ...childRecord, active: false })
  }
}

/** The signal that stops a run: its caller's, and its job's own when the run is in a job. */
export function stopSignal(
  options: Readonly<Pick<ProcessOptions, 'env' | 'signal'>>,
): AbortSignal | undefined {
  const cancelled = jobSignal(options.env?.[jobVariable])
  if (!cancelled) return options.signal
  return options.signal ? AbortSignal.any([options.signal, cancelled]) : cancelled
}
