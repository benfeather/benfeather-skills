// A run's ties to its job: the record of its process group and the job's cancellation.

import type { ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { basename, dirname, join } from 'node:path'

import { cleanEnv } from './git.ts'
import { childJobMarkerVariable, readJobLink } from './job-link.ts'
import { jobSignal, jobVariable, runningJob } from './jobs.ts'
import { atomicJson } from './json-file.ts'
import { pidNamespace } from './pid-namespace.ts'
import { processIdentity } from './process-identity.ts'
import type { ProcessOptions } from './process.ts'

/** Gives each tracked launch its own registration marker, including before its PID is known. */
export function childEnvironment(extra: ProcessOptions['env']): NodeJS.ProcessEnv {
  const env = cleanEnv(extra)
  const jobDir = extra?.[jobVariable]
  if (jobDir !== undefined && jobDir !== '')
    env[childJobMarkerVariable] = join(jobDir, 'children', `${randomUUID()}.job-link`)
  return env
}

/**
 * Records a detached child's process group so it can be reaped if the job's supervisor dies. The
 * release retires the group and saves its nested job's link in the ownership record.
 */
export function ownProcess(
  child: ChildProcess,
  command: readonly string[],
  env: Readonly<NodeJS.ProcessEnv>,
): () => void {
  const pid = child.pid
  const registration = env[childJobMarkerVariable]
  if (registration === undefined || pid === undefined) return () => {}
  const directory = dirname(registration)
  const marker = basename(registration)
  const ownership = join(directory, `${pid}.json`)
  const childRecord = {
    pid,
    // Detached children lead their own group, which holds every descendant that stays in it.
    pgid: pid,
    identity: processIdentity(pid),
    active: true,
    command,
    marker,
    namespace: pidNamespace(),
  }
  atomicJson(ownership, childRecord)
  return () => {
    atomicJson(ownership, { ...childRecord, ...readJobLink(directory, marker), active: false })
  }
}

/**
 * The signal that stops a run: its caller's, and its job's own when the run is in a job, which is
 * first brought up to date (Job.refresh), so a run never starts in a job already cancelled.
 */
export function stopSignal(
  options: Readonly<Pick<ProcessOptions, 'env' | 'signal'>>,
): AbortSignal | undefined {
  runningJob(options.env?.[jobVariable])?.refresh()
  const cancelled = jobSignal(options.env?.[jobVariable])
  if (!cancelled) return options.signal
  return options.signal ? AbortSignal.any([options.signal, cancelled]) : cancelled
}
