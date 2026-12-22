// The marker a detached job worker answers in: its job's ID once the job exists, or the result of
// one that failed to start.

import type { ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { basename, dirname } from 'node:path'

import type { Job } from './jobs.ts'
import { atomicJson, readJson } from './json-file.ts'
import { changeOf, nextLook } from './next-look.ts'
import { ownEnv } from './own-env.ts'
import type { Result } from './result.ts'
import { ToolError } from './tool-error.ts'

/** The variable naming the marker a worker answers in; cleanEnv keeps it from nested jobs. */
export const markerVariable = 'ENGINE_RUNTIME_JOB_MARKER'

/** What a worker's marker says once its job exists. */
export interface Started {
  readonly ok?: boolean
  readonly jobId?: string | null
}

/**
 * Writes the marker of the job this process's worker runs, when it is a worker (markerVariable).
 * @param job - The job the worker runs.
 */
export function announceJob(job: Job): void {
  const marker = ownEnv()[markerVariable]
  if (marker !== undefined && marker !== '')
    atomicJson(marker, { version: 1, jobId: job.record.id, state: job.record.state })
}

/**
 * What a worker's marker says: a running job's ID, or the error of a job that failed to start.
 * @param marker - The marker's path.
 * @returns The job's ID, or the error.
 */
export function startedJob(marker: string): Started {
  const started = readJson<Started & { error?: Result['error'] }>(marker)
  const error = started.ok === false ? started.error : undefined
  if (error !== undefined && error !== null)
    throw new ToolError(error.code, error.message, {
      jobId: started.jobId,
      details: error.details,
    })
  return started
}

/** How long a worker has to answer, and how seldom its marker is looked for meanwhile. */
const answerWithinMs = 10_000
const slowestMs = 100

/**
 * The worker's marker once it appears, or null when the worker ends or ten seconds pass.
 * @param marker - The marker's path.
 * @param child - The worker.
 * @returns What the marker says, or null.
 */
export async function markerOf(marker: string, child: ChildProcess): Promise<Started | null> {
  const deadline = performance.now() + answerWithinMs
  using looks = nextLook({ slowestMs, watched: [changeOf(dirname(marker), basename(marker))] })
  child.once('exit', looks.wake)
  while (performance.now() < deadline) {
    if (existsSync(marker)) return startedJob(marker)
    if (child.exitCode !== null || child.signalCode !== null) return null
    // oxlint-disable-next-line eslint/no-await-in-loop -- a poll: each look follows the last
    await looks.again(deadline - performance.now())
  }
  return null
}
