// Jobs as their folders hold them: the record each job.json keeps, the process groups it started,
// and reading them back, which marks a job whose owner died interrupted and reaps its copies.

import { existsSync, readdirSync } from 'node:fs'
import { join, relative } from 'node:path'

import { inMemoryClaim } from './admission-record.ts'
import { readCancelRequest, type CancelRequest, type JobCancellation } from './job-cancellation.ts'
import { readJobChildren, signalChildren, type ChildRecord } from './job-children.ts'
import { publishJobLink } from './job-link.ts'
import { atomicJson, readJson } from './json-file.ts'
import { ownerGone } from './owner-gone.ts'
import { ToolError } from './tool-error.ts'
import type { Workspace } from './workspace.ts'

/** A job as its job.json keeps it: what it runs, who runs it, its state, artifacts and result. */
export interface JobRecord {
  version: 1
  id: string
  operation: string
  input: unknown
  workspace: string
  /** Queued: waiting for the checkout lease, its work not begun; running once it holds it. */
  state: 'queued' | 'running' | 'passed' | 'failed' | 'cancelled' | 'interrupted'
  /** The process that runs the job: a job worker, the CLI, or a host such as the MCP server. */
  pid: number
  identity: string
  /** The pid namespace `pid` was recorded in (pidNamespace); absent in records written before it. */
  namespace?: string
  /**
   * Whether `pid` runs this job alone (a detached job worker), so `job cancel` may SIGTERM it. A
   * host that runs jobs in-process, like the MCP server, is never signalled.
   */
  dedicated?: boolean
  /** When it began running; a queued job's is when it was queued, until it begins. */
  startedAt: string
  /** When it was queued for the checkout lease, for a job that waited for it. */
  queuedAt?: string
  finishedAt: string | null
  /** Its sources' provenance when it began running, as its tool's hook read it; null without one. */
  provenance: unknown
  /** Its sources' provenance when it finished, or what kept it from being read. */
  finalProvenance: unknown
  /** Whether the two provenances differ: its sources changed while it ran. */
  sourceChanged: boolean
  artifacts: readonly string[]
  result: unknown
  /** The cancellation observed by the owner, when it could record one. */
  cancellation?: JobCancellation
  /** A separate stop request, which can race with the owner's final write. */
  cancelRequest?: CancelRequest
  /**
   * While it waits for engine slots or the GPU lease (slots.ts): how many engine slots, whether a
   * launch waits for the GPU, and since when.
   */
  waiting?: {
    readonly slots: number
    readonly since: string
    readonly gpu?: boolean
    /** Bytes of engine memory its launches wait for. */
    readonly memory?: number
    /** The memory floor a launch waits for the machine's available memory to reach. */
    readonly floor?: FloorWaiting
  }
}

/** The memory floor a job's launch waits for: its GB and the setting that sets it. */
export interface FloorWaiting {
  readonly floorGB: number
  readonly setting: string
  /** The GB the waiting launch's machine last read available; absent in records before it. */
  readonly availableGB?: number
}

/**
 * Writes a job's record to its folder, and the link its artifacts are found by.
 * @param directory - The job's folder.
 * @param record - Its record.
 */
export function saveJob(directory: string, record: Readonly<JobRecord>): void {
  atomicJson(join(directory, 'job.json'), record)
  publishJobLink(record.id, record.artifacts)
}

/**
 * Whether a job has yet to finish: queued for the checkout lease, or running.
 * @param job - The job, by its state.
 * @returns Whether it is queued or running.
 */
export const unsettled = (job: Readonly<Pick<JobRecord, 'state'>>): boolean =>
  job.state === 'queued' || job.state === 'running'

/**
 * The main checkout's jobs folder, which keeps the jobs of worktrees since removed.
 * @param ws - The checkout.
 * @returns The folder.
 */
const mainJobs = (ws: Workspace) => join(ws.mainRoot, relative(ws.root, ws.state), 'jobs')

/**
 * A job's folder: this checkout's, or in a worktree the main checkout's when only it has the job,
 * as for a job adopted from a worktree since removed.
 * @param ws - The checkout.
 * @param id - The job's ID.
 * @returns The folder.
 */
export function jobDirectory(ws: Workspace, id: string): string {
  const own = join(ws.state, 'jobs', id)
  if (!ws.isWorktree || existsSync(join(own, 'job.json'))) return own
  const main = join(mainJobs(ws), id)
  return existsSync(join(main, 'job.json')) ? main : own
}

/**
 * The process groups a job started, with any nested jobs they registered.
 * @param ws - The checkout.
 * @param id - The job's ID.
 * @returns Its children.
 */
export function jobChildren(ws: Workspace, id: string): ChildRecord[] {
  return readJobChildren(jobDirectory(ws, id))
}

/**
 * The job `id`'s record; one whose owner died unsettled (ownerGone, at a glance) reads interrupted,
 * and its copies are reaped. An owner saves its last record before it exits, so the record is read
 * again once the owner is seen gone: one that settled in between keeps its state and result.
 * @param ws - The checkout.
 * @param id - The job's ID.
 * @returns The record.
 */
export function inspectJob(ws: Workspace, id: string): JobRecord {
  if (!/^[a-zA-Z0-9_.-]+$/u.test(id)) throw new ToolError('INVALID_JOB_ID', 'Invalid job ID.')
  const directory = jobDirectory(ws, id)
  const path = join(directory, 'job.json')
  if (!existsSync(path)) throw new ToolError('JOB_NOT_FOUND', `No job ${id}`)
  let job = readJson<JobRecord>(path)
  if (unsettled(job) && ownerGone(directory, job, { glance: true })) {
    job = readJson<JobRecord>(path)
    if (unsettled(job)) {
      job.state = 'interrupted'
      job.finishedAt = new Date().toISOString()
      atomicJson(path, job)
    }
  }
  // Copies outlive a supervisor that was SIGKILLed; reap them whenever the job is looked at.
  if (job.state === 'interrupted') signalChildren(directory, 'SIGKILL')
  // The requester writes separately, so the owner's last save cannot erase a racing request.
  const requested = readCancelRequest(directory)
  return requested === undefined ? job : { ...job, cancelRequest: requested }
}

/**
 * How often a wait reads a job's record: a job.json can run to hundreds of kilobytes, and several
 * agents wait at once, so it is read seldom.
 */
export const JOB_POLL_MS = 2_000

/**
 * The job once it settles: finished, or interrupted when its owner died. At the deadline it returns
 * the job as it stands, still queued or running. A settled job returns at once; inside an engine's
 * live memory claim (the admission ENGINE_RUNTIME_ADMISSION names holds one), an unsettled one fails
 * RESOURCE_BUSY (retryable) rather than wait, since the job may be queued for the very memory the
 * waiter holds.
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
  let job = inspectJob(ws, id)
  if (unsettled(job) && timeoutMs > 0 && inMemoryClaim())
    throw new ToolError(
      'RESOURCE_BUSY',
      `Job ${id} is ${job.state}, and this wait runs inside an engine run that holds engine memory, which waits for nothing: the job may be queued for that very memory. Wait for it outside the engine run, once it ends.`,
      { id, state: job.state },
      { retryable: true },
    )
  while (unsettled(job) && Date.now() < deadline) {
    signal?.throwIfAborted()
    // oxlint-disable-next-line eslint/no-await-in-loop -- a poll: each look follows the last
    await Bun.sleep(Math.min(JOB_POLL_MS, deadline - Date.now()))
    job = inspectJob(ws, id)
  }
  return job
}

/**
 * The checkout's jobs, newest first.
 * @param ws - The checkout.
 * @returns Its jobs' records.
 */
export function listJobs(ws: Workspace): JobRecord[] {
  const path = join(ws.state, 'jobs')
  if (!existsSync(path)) return []
  return readdirSync(path)
    .filter((name) => existsSync(join(path, name, 'job.json')))
    .toSorted()
    .toReversed()
    .flatMap((id) => {
      try {
        return [inspectJob(ws, id)]
      } catch {
        // An unreadable record must not block listing or starting other jobs.
        return []
      }
    })
}
