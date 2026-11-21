// Detached job workers: a request written to the checkout's state, a worker started on it apart
// from its caller, and the marker the worker answers in, with its job's ID once the job exists or
// the result of one that failed to start.

import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'

import { jobVariable, type Job } from './jobs.ts'
import { atomicJson, readJson } from './json-file.ts'
import type { Result } from './result.ts'
import { gpuHeldVariable, heldVariable, memoryHeldVariable } from './slot-pool.ts'
import { ToolError } from './tool-error.ts'
import type { Workspace } from './workspace.ts'

/** The variable naming the marker a worker answers in; cleanEnv keeps it from nested jobs. */
export const markerVariable = 'GODOT_DEV_JOB_MARKER'

/** What a worker's marker says once its job exists. */
export interface Started {
  readonly ok?: boolean
  readonly jobId?: string | null
}

/** Writes the marker of the job this process's worker runs, when it is a worker (markerVariable). */
export function announceJob(job: Job): void {
  const marker = process.env[markerVariable]
  if (marker !== undefined && marker !== '')
    atomicJson(marker, { version: 1, jobId: job.record.id, state: job.record.state })
}

/** What a worker's marker says: a running job's ID, or the error of a job that failed to start. */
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

/** The worker's marker once it appears, or null when the worker exits or ten seconds pass. */
async function markerOf(marker: string, child: ChildProcess): Promise<Started | null> {
  for (let i = 0; i < 100; i++) {
    if (existsSync(marker)) return startedJob(marker)
    if (child.exitCode !== null) return null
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
  /** The caller's own handover variables, which the worker drops with dev-runtime's. */
  readonly handovers?: readonly string[]
}

/**
 * Writes the request under the checkout's state and starts `script` on it in a detached process
 * (`bun script REQUEST MARKER`), in the checkout's root, outside any job `env` names. Returns the
 * worker, the request's path and what its marker said within ten seconds, or null when it said
 * nothing yet.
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
  for (const variable of [
    jobVariable,
    heldVariable,
    gpuHeldVariable,
    memoryHeldVariable,
    ...(launch.handovers ?? []),
  ])
    delete env[variable]
  const child = spawn(process.execPath, [launch.script, request, marker], {
    cwd: launch.ws.root,
    env,
    detached: true,
    stdio: 'ignore',
  })
  child.unref()
  return { child, request, started: await markerOf(marker, child) }
}
