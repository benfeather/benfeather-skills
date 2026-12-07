// Detached job workers: a request written to the checkout's state, a worker started on it apart
// from its caller, and the marker the worker answers in, with its job's ID once the job exists or
// the result of one that failed to start.

import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'

import { admissionVariable } from './admission-record.ts'
import { jobVariable, type Job } from './jobs.ts'
import { atomicJson, readJson } from './json-file.ts'
import { ownEnv } from './own-env.ts'
import type { Result } from './result.ts'
import { ToolError } from './tool-error.ts'
import type { Workspace } from './workspace.ts'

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

/**
 * The worker's marker once it appears, or null when the worker exits or ten seconds pass.
 * @param marker - The marker's path.
 * @param child - The worker.
 * @returns What the marker says, or null.
 */
async function markerOf(marker: string, child: ChildProcess): Promise<Started | null> {
  for (let i = 0; i < 100; i++) {
    if (existsSync(marker)) return startedJob(marker)
    if (child.exitCode !== null) return null
    // oxlint-disable-next-line eslint/no-await-in-loop -- a poll: each look follows the last
    await Bun.sleep(100)
  }
  return null
}

/** A detached worker to start: the script this Bun runs, the request it reads, and its env. */
export interface WorkerLaunch {
  readonly ws: Workspace
  readonly script: string
  readonly request: unknown
  readonly env: Readonly<Record<string, string | undefined>>
}

/**
 * Writes the request under the checkout's state and starts `script` on it in a detached process
 * (`bun script REQUEST MARKER`), in the checkout's root, outside any job `env` names. Returns the
 * worker, the request's path and what its marker said within ten seconds, or null when it said
 * nothing yet.
 * @param launch - The checkout, script, request and environment.
 * @returns The worker, the request's path and what its marker said.
 */
export async function launchWorker(
  launch: Readonly<WorkerLaunch>,
): Promise<{ child: ChildProcess; request: string; started: Started | null }> {
  const id = crypto.randomUUID()
  const directory = join(launch.ws.state, 'requests')
  mkdirSync(directory, { recursive: true })
  const request = join(directory, `${id}.json`)
  const marker = join(directory, `${id}.started.json`)
  atomicJson(request, launch.request)
  // A job started on purpose outlives the job it was started inside, so it is none of its runs and
  // holds none of its grants: it claims its own lease and slots.
  const env = { ...launch.env }
  for (const variable of [jobVariable, admissionVariable]) delete env[variable]
  const child = spawn(process.execPath, [launch.script, request, marker], {
    cwd: launch.ws.root,
    env,
    detached: true,
    stdio: 'ignore',
  })
  child.unref()
  return { child, request, started: await markerOf(marker, child) }
}
