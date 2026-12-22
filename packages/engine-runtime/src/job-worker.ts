// Detached job workers: a request written to the checkout's state, and a worker started on it apart
// from its caller, which answers in its marker (job-marker.ts).

import { spawn, type ChildProcess } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'

import { admissionVariable } from './admission-record.ts'
import { markerOf, type Started } from './job-marker.ts'
import { jobVariable } from './jobs.ts'
import { atomicJson } from './json-file.ts'
import type { Workspace } from './workspace.ts'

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
