// What a launch waiting on the pools says, and where: a job's waits go to its slot-wait log, the
// rest to stderr, and a job's stop signal ends its wait. Admission (admission.ts) takes the grants.

import { join } from 'node:path'

import { jobSignal, jobVariable, runningJob, type Job } from './jobs.ts'
import { sayTo } from './slot-wait.ts'

/** The job's cancellation, beside the caller's: `job cancel` ends a wait in the queue. */
export function stopSignal(
  options: Readonly<{ signal?: AbortSignal | undefined }>,
  jobDirectory: string | undefined,
): AbortSignal | undefined {
  const cancelled = jobSignal(jobDirectory)
  return options.signal !== undefined && cancelled !== undefined
    ? AbortSignal.any([options.signal, cancelled])
    : (options.signal ?? cancelled)
}

/**
 * The log a job's launches write their wait notices to: the running job's slot-wait log, or the
 * same file in the job's folder from a launch in another of its processes.
 */
export function waitLog(
  job: Job | undefined,
  jobDirectory: string | undefined,
): string | undefined {
  if (job !== undefined) return job.log('slot-wait')
  return jobDirectory === undefined || jobDirectory === ''
    ? undefined
    : join(jobDirectory, 'logs', 'slot-wait.log')
}

/**
 * Says a grant's note where the launch's wait notices go: stderr, and its job's slot-wait log when
 * its processes (`env`) run inside a job.
 */
export function sayNote(
  env: Readonly<Record<string, string | undefined>> | undefined,
  note: string,
): void {
  const jobDirectory = env?.[jobVariable]
  sayTo(waitLog(runningJob(jobDirectory), jobDirectory), note)
}
