// Jobs as their folders hold them: the record each job.json keeps, the process groups it started,
// and reading them back, which marks a job whose owner died interrupted and reaps its copies.

import { existsSync, readdirSync } from 'node:fs'
import { join, relative } from 'node:path'

import { liveAdmission } from './admission-record.ts'
import { publishJobLink, readJobLink, type ChildJobLink } from './job-link.ts'
import { atomicJson, readJson } from './json-file.ts'
import { observable } from './observable.ts'
import { ownerGone } from './owner-gone.ts'
import { alive } from './process-identity.ts'
import { poolsRoot } from './slot-pool.ts'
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
  /** The checkout's mark when the job began running (`readMark` reads it); older records differ. */
  provenance: unknown
  /** The checkout's mark when it finished, or what kept it from being taken. */
  finalProvenance: unknown
  sourceChanged: boolean
  /**
   * False when its operation declared it reads no Markdown file, so a doc edited while it ran
   * leaves its evidence standing; absent otherwise, as in records from before it.
   */
  readsMarkdown?: false
  artifacts: readonly string[]
  artifactHashes: Readonly<Record<string, string>>
  result: unknown
  /** The checkout the job ran in, when a merge or worktree remove copied it here as that went. */
  adoptedFrom?: string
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

/** Writes a job's record to its folder, and the link its artifacts are found by. */
export function saveJob(directory: string, record: Readonly<JobRecord>): void {
  atomicJson(join(directory, 'job.json'), record)
  publishJobLink(record.id, record.artifacts)
}

/** Whether a job has yet to finish: queued for the checkout lease, or running. */
export const unsettled = (job: Readonly<Pick<JobRecord, 'state'>>): boolean =>
  job.state === 'queued' || job.state === 'running'

/** One process group a job started, written by whichever process started it. */
export type ChildRecord = Partial<ChildJobLink> & {
  readonly pid: number
  /** The group the child leads; signalling it reaches every descendant that stayed in it. */
  readonly pgid: number
  readonly identity: string
  readonly active: boolean
  readonly command?: readonly string[]
  /** The pid namespace `pid` was recorded in; absent in records written before it. */
  readonly namespace?: string
}

type StoredChild = ChildRecord & { readonly marker?: string }

/** The main checkout's jobs folder, which keeps the jobs of worktrees since removed. */
const mainJobs = (ws: Workspace) => join(ws.mainRoot, relative(ws.root, ws.state), 'jobs')

/**
 * A job's folder: this checkout's, or in a worktree the main checkout's when only it has the job,
 * as for a job adopted from a worktree since removed.
 */
export function jobDirectory(ws: Workspace, id: string): string {
  const own = join(ws.state, 'jobs', id)
  if (!ws.isWorktree || existsSync(join(own, 'job.json'))) return own
  const main = join(mainJobs(ws), id)
  return existsSync(join(main, 'job.json')) ? main : own
}

/** A job record's artifact hashes; a record written before they were sealed has none. */
export function sealedHashes(
  record: Readonly<{ artifactHashes?: Readonly<Record<string, string>> }>,
): Readonly<Record<string, string>> {
  return record.artifactHashes ?? {}
}

function storedChildren(directory: string): StoredChild[] {
  if (!existsSync(directory)) return []
  return readdirSync(directory)
    .filter((name) => name.endsWith('.json'))
    .flatMap((name) => {
      try {
        const child = readJson<Omit<StoredChild, 'pgid'> & { pgid?: number }>(join(directory, name))
        return [{ ...child, pgid: child.pgid ?? child.pid }]
      } catch {
        // A record mid-write is skipped; its writer still owns the child.
        return []
      }
    })
}

/** The process groups a job started, with any nested jobs they registered. */
export function jobChildren(ws: Workspace, id: string): ChildRecord[] {
  const directory = join(jobDirectory(ws, id), 'children')
  return storedChildren(directory).map(({ marker, ...child }) => ({
    ...child,
    ...readJobLink(directory, marker),
  }))
}

/** Signals a live child's process group; false when it had already exited. */
function signalGroup(child: ChildRecord, signal: NodeJS.Signals): boolean {
  if (!alive(child.pid, child.identity)) return false
  try {
    process.kill(process.platform === 'win32' ? child.pid : -child.pgid, signal)
    return true
  } catch {
    // Already exited.
    return false
  }
}

/**
 * Signals each live process group the job still owns; SIGKILL also retires their records. Groups
 * this process can't observe are left, records and all, for a cancel from where they run.
 */
export function signalChildren(ws: Workspace, id: string, signal: NodeJS.Signals): number {
  let signalled = 0
  const directory = join(jobDirectory(ws, id), 'children')
  for (const child of storedChildren(directory).filter((c) => c.active && observable(c))) {
    if (signalGroup(child, signal)) signalled++
    if (signal === 'SIGKILL')
      atomicJson(join(directory, `${child.pid}.json`), {
        ...child,
        ...readJobLink(directory, child.marker),
        active: false,
      })
  }
  return signalled
}

/**
 * The job `id`'s record; one whose owner died unsettled (ownerGone, at a glance) reads interrupted,
 * and its copies are reaped.
 */
export function inspectJob(ws: Workspace, id: string): JobRecord {
  if (!/^[a-zA-Z0-9_.-]+$/u.test(id)) throw new ToolError('INVALID_JOB_ID', 'Invalid job ID.')
  const path = join(jobDirectory(ws, id), 'job.json')
  if (!existsSync(path)) throw new ToolError('JOB_NOT_FOUND', `No job ${id}`)
  const job = readJson<JobRecord>(path)
  if (unsettled(job) && ownerGone(jobDirectory(ws, id), job, { glance: true })) {
    job.state = 'interrupted'
    job.finishedAt = new Date().toISOString()
    atomicJson(path, job)
  }
  // Copies outlive a supervisor that was SIGKILLed; reap them whenever the job is looked at.
  if (job.state === 'interrupted') signalChildren(ws, id, 'SIGKILL')
  return job
}

/**
 * How often a wait reads a job's record: a job.json can run to hundreds of kilobytes, and several
 * agents wait at once, so it is read seldom.
 */
export const JOB_POLL_MS = 2_000

/** Whether this process runs inside an admission that holds engine memory. */
const inClaim = (): boolean => liveAdmission(poolsRoot(), process.env)?.memory !== undefined

/**
 * The job once it settles: finished, or interrupted when its owner died. At the deadline it returns
 * the job as it stands, still queued or running. A settled job returns at once; inside an engine's
 * live memory claim (the admission DEV_RUNTIME_ADMISSION names holds one), an unsettled one fails
 * RESOURCE_BUSY (retryable) rather than wait, since the job may be queued for the very memory the
 * waiter holds.
 */
export async function settledJob(
  ws: Workspace,
  id: string,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<JobRecord> {
  const deadline = Date.now() + timeoutMs
  let job = inspectJob(ws, id)
  if (unsettled(job) && timeoutMs > 0 && inClaim())
    throw new ToolError(
      'RESOURCE_BUSY',
      `Job ${id} is ${job.state}, and this wait runs inside an engine run that holds engine memory, which waits for nothing: the job may be queued for that very memory. Wait for it outside the engine run, once it ends.`,
      { id, state: job.state },
      { retryable: true },
    )
  while (unsettled(job) && Date.now() < deadline) {
    signal?.throwIfAborted()
    await Bun.sleep(Math.min(JOB_POLL_MS, deadline - Date.now()))
    job = inspectJob(ws, id)
  }
  return job
}

/** The checkout's jobs, newest first. */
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
