// What a launch waiting on the pools says, and where: a job's waits go to its slot-wait log, the
// rest to stderr, and a job's stop signal ends its wait. Admission (admission.ts) takes the grants.

import { join } from 'node:path'

import { jobSignal, jobVariable, runningJob, type Job } from './jobs.ts'
import { sayTo } from './slot-wait.ts'

/**
 * The job's cancellation, beside the launch's own signals: `job cancel` ends a wait in the queue.
 * @param signals - The launch's own signals, those it has.
 * @param jobDirectory - The job's folder, if the launch runs in one.
 * @returns A signal that aborts with the first of them.
 */
export function stopSignal(
  signals: readonly (AbortSignal | undefined)[],
  jobDirectory: string | undefined,
): AbortSignal {
  const all = [...signals, jobSignal(jobDirectory)]
  return AbortSignal.any(all.filter((signal) => signal !== undefined))
}

/**
 * The log a job's launches write their wait notices to: the running job's slot-wait log, or the
 * same file in the job's folder from a launch in another of its processes.
 * @param job - The job, if the launch owns one.
 * @param jobDirectory - The job's folder, if the launch runs in one.
 * @returns The log's path, or undefined.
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
 * @param env - The launch's environment, which may name its job.
 * @param note - The note.
 */
export function sayNote(
  env: Readonly<Record<string, string | undefined>> | undefined,
  note: string,
): void {
  const jobDirectory = env?.[jobVariable]
  sayTo(waitLog(runningJob(jobDirectory), jobDirectory), note)
}
