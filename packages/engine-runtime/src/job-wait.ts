// Waiting on a job from any process: its record's next write brings the look that finds it settled,
// and a slow poll finds the one whose owner died.

import { inMemoryClaim } from './admission-record.ts'
import { inspectJob, jobDirectory, unsettled, type JobRecord } from './job-store.ts'
import { changeOf, nextLook } from './next-look.ts'
import { ToolError } from './tool-error.ts'
import type { Workspace } from './workspace.ts'

/**
 * How seldom a wait reads a job's record while its file stands unchanged, for an owner that died: a
 * job.json can run to hundreds of kilobytes, and several agents wait at once.
 */
export const JOB_POLL_MS = 2_500

/**
 * The job once it settles, which its record's write tells of, or as it stands at the deadline.
 * @param ws - The checkout.
 * @param id - The job's ID.
 * @param until - The deadline, by Date.now, the slowest look and what ends the wait early.
 * @param until.deadline - The deadline.
 * @param until.slowestMs - The longest between two reads of a record that stands unchanged.
 * @param until.signal - What ends the wait early.
 * @returns The record.
 */
export async function settledBy(
  ws: Workspace,
  id: string,
  {
    deadline,
    slowestMs,
    signal,
  }: Readonly<{ deadline: number; slowestMs: number; signal?: AbortSignal | undefined }>,
): Promise<JobRecord> {
  let job = inspectJob(ws, id)
  using looks = nextLook({
    slowestMs,
    signal,
    watched: [changeOf(jobDirectory(ws, id), 'job.json')],
  })
  while (unsettled(job) && Date.now() < deadline) {
    signal?.throwIfAborted()
    // oxlint-disable-next-line eslint/no-await-in-loop -- a poll: each look follows the last
    await looks.again(deadline - Date.now())
    job = inspectJob(ws, id)
  }
  return job
}

/**
 * The job once it settles: finished, or interrupted when its owner died. At the deadline it returns
 * the job as it stands, still queued or running. A settled job returns at once; inside an engine's
 * live memory claim (the admission ENGINE_RUNTIME_ADMISSION names holds one), an unsettled one
 * fails RESOURCE_BUSY (retryable) rather than wait, since the job may be queued for the very memory
 * the waiter holds.
 * @param ws - The checkout.
 * @param id - The job's ID.
 * @param timeoutMs - How long to wait.
 * @param signal - What ends the wait early.
 * @returns The record, settled or as it stands at the deadline.
 */
export async function settledJob(
  ws: Workspace,
  id: string,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<JobRecord> {
  const deadline = Date.now() + timeoutMs
  const job = inspectJob(ws, id)
  if (unsettled(job) && timeoutMs > 0 && inMemoryClaim())
    throw new ToolError(
      'RESOURCE_BUSY',
      `Job ${id} is ${job.state}, and this wait runs inside an engine run that holds engine memory, which waits for nothing: the job may be queued for that very memory. Wait for it outside the engine run, once it ends.`,
      { id, state: job.state },
      { retryable: true },
    )
  const settled = await settledBy(ws, id, { deadline, slowestMs: JOB_POLL_MS, signal })
  return settled
}
