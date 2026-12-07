// A run's ties to its job: the record of its process group and the job's cancellation.

import type { ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { basename, dirname, join } from 'node:path'

import { cleanEnv } from './git.ts'
import { childJobMarkerVariable, readJobLink } from './job-link.ts'
import { jobSignal, jobVariable, runningJob } from './jobs.ts'
import { atomicJson } from './json-file.ts'
import { processRecord } from './process-record.ts'
import type { ProcessOptions } from './process.ts'

/**
 * Gives each tracked launch its own registration marker, including before its PID is known.
 * @param extra - The launch's own environment, if any.
 * @returns The child's environment.
 */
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
 * @param child - The launched child.
 * @param command - Its command.
 * @param env - Its environment, which names its marker.
 * @returns Forgets the child once it has ended.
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
    ...processRecord(pid),
    // Detached children lead their own group, which holds every descendant that stays in it.
    pgid: pid,
    active: true,
    command,
    marker,
  }
  atomicJson(ownership, childRecord)
  return () => {
    atomicJson(ownership, { ...childRecord, ...readJobLink(directory, marker), active: false })
  }
}

/**
 * The signal that stops a run: its caller's, and its job's own when the run is in a job, which is
 * first brought up to date (Job.refresh), so a run never starts in a job already cancelled.
 * @param options - The launch's environment and its own signal, if any.
 * @returns The signal, or undefined.
 */
export function stopSignal(
  options: Readonly<Pick<ProcessOptions, 'env' | 'signal'>>,
): AbortSignal | undefined {
  runningJob(options.env?.[jobVariable])?.refresh()
  const cancelled = jobSignal(options.env?.[jobVariable])
  if (!cancelled) return options.signal
  return options.signal ? AbortSignal.any([options.signal, cancelled]) : cancelled
}
