// Asking a job's owner to cancel it: a request in the job's folder that every owner checks for, and
// a signal to the one that runs nothing else.

import { cancelRequest } from './job-cancellation.ts'
import type { JobRecord } from './job-store.ts'
import { runningJob } from './jobs.ts'
import { atomicJson } from './json-file.ts'
import { observable } from './observable.ts'
import { pidNamespace } from './pid-namespace.ts'
import { alive } from './process-identity.ts'

/**
 * Asks `job`'s owner to cancel it; one that is this process, or a dedicated worker, does at once.
 * @param job - The job.
 * @param directory - Its folder.
 */
export function requestCancel(job: Readonly<JobRecord>, directory: string): void {
  const local = runningJob(directory)
  atomicJson(cancelRequest(directory), {
    requestedAt: new Date().toISOString(),
    pid: process.pid,
    namespace: pidNamespace(),
  })
  if (local === undefined) signalWorker(job)
  else local.refresh()
}

/**
 * Sends SIGTERM to the job's owner, if it is a live worker that runs this job alone.
 * @param job - The job.
 */
function signalWorker(job: Readonly<JobRecord>): void {
  if (job.dedicated !== true || !observable(job) || !alive(job.pid, job.identity)) return
  try {
    process.kill(job.pid, 'SIGTERM')
  } catch (error) {
    // Settlement can let the worker exit after the liveness check.
    if (!(error instanceof Error && 'code' in error && error.code === 'ESRCH')) throw error
  }
}
