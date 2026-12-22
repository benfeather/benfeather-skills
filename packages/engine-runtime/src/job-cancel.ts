// Cancelling a job from any process: through its owner where it can, its process groups directly
// where the owner doesn't settle it, and saying so where it can see neither (another pid namespace).

import { heartbeatTiming } from './heartbeat.ts'
import { requestCancel } from './job-cancel-request.ts'
import { signalChildren } from './job-children.ts'
import { inspectJob, jobChildren, jobDirectory, unsettled, type JobRecord } from './job-store.ts'
import { settledBy } from './job-wait.ts'
import { observable } from './observable.ts'
import type { Workspace } from './workspace.ts'

/**
 * What a cancel could not confirm: the job's owner, or process groups it still records, run in a
 * pid namespace the cancelling process can't see (a sandbox, or a run escalated out of one).
 */
export interface UnverifiedCancel {
  readonly reason: string
  /** Whether the job's owner is among them, unsettled. */
  readonly owner: boolean
  /** The pids of the unseen process groups the job still records as active. */
  readonly children: readonly number[]
}

/** A cancelled job's record, and what the cancel could not confirm, when it could not. */
export type CancelledJob = JobRecord & { readonly unverified?: UnverifiedCancel }

/**
 * What a cancel of `job` could not confirm, if anything.
 * @param ws - The checkout the job belongs to.
 * @param job - The job's record.
 * @returns What could not be confirmed, or undefined.
 */
function unverified(ws: Workspace, job: Readonly<JobRecord>): UnverifiedCancel | undefined {
  const owner = unsettled(job) && !observable(job)
  const children = jobChildren(ws, job.id)
    .filter((child) => child.active && !observable(child))
    .map((child) => child.pid)
  if (!owner && children.length === 0) return undefined
  return {
    reason: `job ${job.id} runs processes in another pid namespace (a sandbox, or a run escalated out of one) that this one can't see, so they were neither confirmed stopped nor signalled; its records are kept. Run job cancel again from the context that started it`,
    owner,
    children,
  }
}

/** How seldom a cancel looks whether the owner settled the job, or died, with no word of it. */
const slowestMs = 125

/**
 * Cancels a running job. A dedicated job worker gets SIGTERM; any other owner (the CLI, the MCP
 * server) gets a cancel request it polls, so the host itself is never signalled. When the owner has
 * not settled the job within `waitMs`, its process groups get SIGTERM directly. An owner this
 * process can't observe is waited for at least until its heartbeat, should it have died, reads
 * stale (staleMs and a beat). A job whose owner or groups this process can't observe is left as it
 * is, saying so (unverified), for a retry.
 * @param ws - The checkout the job belongs to.
 * @param id - The job's ID.
 * @param waitMs - How long its owner has to settle it.
 * @returns The job once settled, with what could not be confirmed.
 */
export async function cancelJob(ws: Workspace, id: string, waitMs = 10_000): Promise<CancelledJob> {
  const job = inspectJob(ws, id)
  if (!unsettled(job)) return withGaps(ws, job)
  const directory = jobDirectory(ws, id)
  requestCancel(job, directory)
  const { staleMs, beatMs } = heartbeatTiming
  const deadline = Date.now() + (observable(job) ? waitMs : Math.max(waitMs, staleMs + beatMs))
  const current = await settledBy(ws, id, { deadline, slowestMs })
  if (unsettled(current)) signalChildren(directory, 'SIGTERM')
  return withGaps(ws, current)
}

function withGaps(ws: Workspace, job: Readonly<JobRecord>): CancelledJob {
  const gaps = unverified(ws, job)
  return gaps === undefined ? job : { ...job, unverified: gaps }
}
