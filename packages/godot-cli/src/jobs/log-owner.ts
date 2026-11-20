// Who writes a log `wait` watches, so the wait ends with it: the job whose folder holds the log,
// the process start process whose log it is, or a process the caller names by --pid.
import { existsSync } from 'node:fs'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'

import { alive, inspectJob, JOB_POLL_MS, unsettled, type Workspace } from 'dev-runtime'

import { managedProcesses } from '../editor/processes.ts'

/** How a log's owner ended: the error code, the owner and its end state, and their details. */
export type OwnerEnd = {
  readonly code: 'JOB_ENDED' | 'PROCESS_ENDED'
  readonly summary: string
  readonly details: Readonly<Record<string, unknown>>
}

/** The owner's end once it has ended, else null. */
type Owner = () => OwnerEnd | null

/** A process the caller names: ended once it is gone. */
const pidOwner =
  (pid: number): Owner =>
  () =>
    alive(pid)
      ? null
      : { code: 'PROCESS_ENDED', summary: `Process ${pid} exited`, details: { pid } }

/** A job: ended once it settles, its record read at most once a poll. */
function jobOwner(ws: Workspace, id: string): Owner {
  let readAt = Number.NEGATIVE_INFINITY
  return () => {
    if (Date.now() - readAt < JOB_POLL_MS) return null
    readAt = Date.now()
    const job = inspectJob(ws, id)
    if (unsettled(job)) return null
    return {
      code: 'JOB_ENDED',
      summary: `Job ${id} (${job.operation}) ended ${job.state}`,
      details: { jobId: id, state: job.state },
    }
  }
}

/** A process start process: ended once its supervisor exits, in the state it recorded. */
function processOwner(ws: Workspace, name: string, pid: number, identity: string): Owner {
  return () => {
    if (alive(pid, identity)) return null
    const state = managedProcesses(ws).find((p) => p.name === name)?.state ?? 'exited'
    return {
      code: 'PROCESS_ENDED',
      summary: `Process ${name} (pid ${pid}) ended ${state}`,
      details: { name, pid, state },
    }
  }
}

/** The ID of the job whose folder holds `path`, when one does. */
function owningJob(ws: Workspace, path: string): string | undefined {
  const jobs = join(ws.state, 'jobs')
  const inside = relative(jobs, path)
  if (inside.startsWith('..') || isAbsolute(inside)) return undefined
  const [id, ...rest] = inside.split(sep)
  return id !== undefined && rest.length > 0 && existsSync(join(jobs, id, 'job.json'))
    ? id
    : undefined
}

/**
 * The end of whichever of the log's owners has ended first: the process `pid`, the job whose folder
 * holds the log, or the process start process that writes it. Null while they all run.
 */
export function logOwner(ws: Workspace, path: string, pid?: number): () => OwnerEnd | null {
  const id = owningJob(ws, path)
  const managed = managedProcesses(ws).find((p) => resolve(p.log) === path)
  const owners = [
    ...(pid === undefined ? [] : [pidOwner(pid)]),
    ...(id === undefined ? [] : [jobOwner(ws, id)]),
    ...(managed ? [processOwner(ws, managed.name, managed.pid, managed.identity)] : []),
  ]
  return () => {
    for (const owner of owners) {
      const end = owner()
      if (end) return end
    }
    return null
  }
}
