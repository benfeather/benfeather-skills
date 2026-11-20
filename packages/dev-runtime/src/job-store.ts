// Jobs as their folders hold them: the record each job.json keeps, the process groups it started,
// and reading them back, which marks a job whose owner died interrupted and reaps its copies.

import { existsSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

import { readJobLink, type ChildJobLink } from './job-link.ts'
import { atomicJson, readJson } from './json-file.ts'
import { alive, pidNamespace } from './process-identity.ts'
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
  provenance: unknown
  finalProvenance: unknown
  sourceChanged: boolean
  artifacts: readonly string[]
  artifactHashes: Readonly<Record<string, string>>
  result: unknown
  /** The checkout the job ran in, when a merge or worktree remove copied it here as that went. */
  adoptedFrom?: string
  /**
   * While it waits for engine slots or the GPU lease (slots.ts): how many engine slots, whether a
   * launch waits for the GPU, and since when.
   */
  waiting?: { readonly slots: number; readonly since: string; readonly gpu?: boolean }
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

/** A job's cancel request, which its owner polls for (Job). */
export const cancelRequest = (directory: string): string => join(directory, 'cancel.json')

/**
 * Whether this process can observe a recorded process: it was recorded in this pid namespace, or
 * the record (written before namespaces were) or this process can't say. Another namespace's pid
 * names nothing here, or another process, so it is neither judged dead nor signalled.
 */
export function observable(record: Readonly<{ namespace?: string }>): boolean {
  const here = pidNamespace()
  return (
    record.namespace === undefined ||
    record.namespace === '' ||
    here === '' ||
    record.namespace === here
  )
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
 * The job `id`'s record; one whose process died unsettled reads interrupted. One whose process this
 * one can't observe keeps its state.
 */
export function inspectJob(ws: Workspace, id: string): JobRecord {
  if (!/^[a-zA-Z0-9_.-]+$/u.test(id)) throw new ToolError('INVALID_JOB_ID', 'Invalid job ID.')
  const path = join(jobDirectory(ws, id), 'job.json')
  if (!existsSync(path)) throw new ToolError('JOB_NOT_FOUND', `No job ${id}`)
  const job = readJson<JobRecord>(path)
  if (unsettled(job) && observable(job) && !alive(job.pid, job.identity)) {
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

/**
 * The job once it settles: finished, or interrupted when its owner died. At the deadline it returns
 * the job as it stands, still queued or running.
 */
export async function settledJob(
  ws: Workspace,
  id: string,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<JobRecord> {
  const deadline = Date.now() + timeoutMs
  let job = inspectJob(ws, id)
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

type Owner = Pick<JobRecord, 'pid' | 'identity' | 'namespace' | 'state'>

function readOwner(path: string): Owner | undefined {
  try {
    const { pid, identity, namespace, state } = readJson<JobRecord>(path)
    return { pid, identity, state, ...(namespace === undefined ? {} : { namespace }) }
  } catch {
    // A record mid-write is read again at the next look.
    return undefined
  }
}

/**
 * A check of whether the wrapper job in `directory` has ended: settled, asked to cancel, or its
 * owner gone. Its record, which can run to hundreds of kilobytes, is read again only when it
 * changes; a wrapper whose owner this process can't observe ends only by its record.
 */
export function wrapperEnded(directory: string): () => boolean {
  const path = join(directory, 'job.json')
  let seen = -1
  let owner: Owner | undefined
  return () => {
    if (existsSync(cancelRequest(directory))) return true
    if (!existsSync(path)) return false
    const changed = statSync(path).mtimeMs
    if (changed !== seen) {
      seen = changed
      owner = readOwner(path) ?? owner
    }
    if (owner === undefined) return false
    return !unsettled(owner) || (observable(owner) && !alive(owner.pid, owner.identity))
  }
}
