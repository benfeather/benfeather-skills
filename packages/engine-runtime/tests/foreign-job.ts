// A job as a run in another pid namespace (a sandbox, or a run escalated out of one) records it.
import { readFileSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { vi } from 'vitest'

import { beatStamp } from '../src/beat-stamp.ts'
import { heartbeatTiming } from '../src/heartbeat.ts'
import { Job, type Workspace } from '../src/index.ts'
import { jobHeartbeat } from '../src/job-heartbeat.ts'
import { pidNamespace } from '../src/pid-namespace.ts'

/** A pid namespace other than this process's. */
export const elsewhere = '0:1'

/**
 * Whether this process reads its pid namespace (Linux's /proc), so a record from another one is
 * told apart. Elsewhere (macOS) every record is observable, and the tests of foreign ones skip.
 */
export const namespaces = pidNamespace() !== ''

/**
 * A running job whose owner, a pid this namespace can't see, runs in another pid namespace, its
 * heartbeat fresh. Returns its ID and folder.
 */
export function foreignJob(ws: Readonly<Workspace>): { id: string; directory: string } {
  const job = new Job(ws, 'render', {})
  job.finish('passed', null)
  const path = join(job.directory, 'job.json')
  const record = JSON.parse(readFileSync(path, 'utf8')) as object
  const owner = { pid: 2147483647, identity: 'absent', namespace: elsewhere }
  writeFileSync(path, JSON.stringify({ ...record, ...owner, state: 'running', finishedAt: null }))
  return { id: job.record.id, directory: job.directory }
}

/** Sets the heartbeat of the job in `directory` as last beaten `ageMs` ago, stamp and mtime. */
export function beatAgo(directory: string, ageMs: number): void {
  const now = beatStamp()
  const stamp = now === null ? '' : JSON.stringify({ ...now, monotonicMs: now.monotonicMs - ageMs })
  writeFileSync(jobHeartbeat(directory), stamp)
  const at = new Date(Date.now() - ageMs)
  utimesSync(jobHeartbeat(directory), at, at)
}

/** What `look` sees once this process has watched the heartbeats it saw go untouched for staleMs. */
export function staleLater<T>(look: () => T): T {
  const now = performance.now()
  const clock = vi.spyOn(performance, 'now').mockReturnValue(now + heartbeatTiming.staleMs + 1)
  try {
    return look()
  } finally {
    clock.mockRestore()
  }
}
