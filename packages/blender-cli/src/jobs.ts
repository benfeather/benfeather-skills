// Jobs: a long bake or render started in a detached worker, its ID returned at once, then waited
// for, read or cancelled by that ID. They live in the checkout's .tmp/blender-cli/jobs/.

import { rmSync } from 'node:fs'
import {
  cancelJob,
  describeWait,
  inspectJob,
  jobDirectory,
  launchWorker,
  listJobs,
  settledJob,
  ToolError,
  unsettled,
  type JobRecord,
  type Workspace,
} from '@benfeather-skills/engine-runtime'

import { parseCommand } from './args.ts'
import { entryPointPath } from './entry-point.ts'
import { runRequest, type Session } from './execute.ts'
import { blenderPool } from './limits.ts'

/** How many settled jobs a checkout keeps; older ones go as a new one starts. */
const keptJobs = 30

/**
 * Removes the settled jobs past the newest `keptJobs` of `previous` (newest first).
 * @param ws - The checkout whose jobs are pruned.
 * @param previous - Its jobs before this one.
 */
export function pruneJobs(ws: Workspace, previous: readonly Readonly<JobRecord>[]): void {
  for (const job of previous.filter((record) => !unsettled(record)).slice(keptJobs))
    rmSync(jobDirectory(ws, job.id), { recursive: true, force: true })
}

/** What a job worker is asked to run: blender-cli's command line, from the caller's folder. */
export interface JobRequest {
  readonly argv: readonly string[]
  readonly cwd: string
  readonly timeoutS?: number | undefined
}

/**
 * Starts the run or check `argv` names as a job in a detached worker and returns its ID once the
 * job exists, so a bake outlives the call that started it.
 * @param session - The caller's environment.
 * @param ws - The checkout the job belongs to.
 * @param request - The command line and the caller's folder.
 * @returns The job's ID and the command that waits for it.
 */
export async function startJob(
  session: Readonly<Session>,
  ws: Workspace,
  request: Readonly<JobRequest>,
): Promise<{ jobId: string; next: string }> {
  const command = parseCommand(request.argv[0], request.argv.slice(1))
  if (command.kind !== 'run' && command.kind !== 'check')
    throw new ToolError('INVALID_ARGUMENT', 'job start runs run or a check, as sheet or selftest.')
  // Its files are looked for now, while the caller is here to be told.
  runRequest(command, request.cwd)
  const launched = await launchWorker({
    ws,
    script: entryPointPath('worker'),
    request,
    env: session.env,
  })
  const id = launched.started?.jobId
  if (id === undefined || id === null)
    throw new ToolError(
      'JOB_NOT_STARTED',
      `The job worker made no job within 10 s${launched.child.exitCode === null ? '' : `, and exited ${launched.child.exitCode}`}; its request is ${launched.request}.`,
    )
  return { jobId: id, next: `blender-cli job wait ${id}` }
}

/**
 * The job's row: its ID, command, state, times, and what it waits for.
 * @param ws - The checkout, whose pool describes a wait.
 * @param job - The job's record.
 * @returns The row.
 */
function jobRow(ws: Workspace, job: Readonly<JobRecord>): Readonly<Record<string, unknown>> {
  return {
    id: job.id,
    operation: job.operation,
    state: job.state,
    startedAt: job.startedAt,
    finishedAt: job.finishedAt,
    ...(job.waiting ? { waiting: describeWait(ws, blenderPool(ws), job.waiting) } : {}),
  }
}

/**
 * The job once it settles, with its result; JOB_WAIT_TIMEOUT after `timeoutS` while it runs.
 * @param session - The caller's session, whose signal ends the wait.
 * @param ws - The checkout the job belongs to.
 * @param id - The job's ID.
 * @param timeoutS - How long to wait.
 * @returns The job's row and result.
 */
export async function waitJob(
  session: Readonly<Session>,
  ws: Workspace,
  id: string,
  timeoutS: number,
): Promise<unknown> {
  const job = await settledJob(ws, id, timeoutS * 1000, session.signal)
  if (unsettled(job))
    throw new ToolError(
      'JOB_WAIT_TIMEOUT',
      `Job ${job.id} (${job.operation}) is still ${job.state} after ${timeoutS} s${job.waiting ? `, ${describeWait(ws, blenderPool(ws), job.waiting)}` : ''}; wait again, or job cancel it.`,
      jobRow(ws, job),
      { retryable: true },
    )
  return { ...jobRow(ws, job), result: job.result }
}

/**
 * One job's row and result, or every job's row, newest first.
 * @param ws - The checkout whose jobs are listed.
 * @param id - The job's ID, or none for every job.
 * @returns The rows, with the one job's result.
 */
export function jobStatus(ws: Workspace, id?: string): unknown {
  if (id !== undefined) {
    const job = inspectJob(ws, id)
    return { ...jobRow(ws, job), result: job.result }
  }
  return listJobs(ws).map((job) => jobRow(ws, job))
}

/**
 * Cancels the job, stopping its Blender, and returns its row once it settles, with what the
 * cancel could not confirm.
 * @param ws - The checkout the job belongs to.
 * @param id - The job's ID.
 * @returns The settled row and what the cancel could not confirm.
 */
export async function stopJob(ws: Workspace, id: string): Promise<unknown> {
  const job = await cancelJob(ws, id)
  // An unverified that is undefined drops out of the JSON every result is read as
  return { ...jobRow(ws, job), unverified: job.unverified }
}
