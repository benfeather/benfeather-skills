// Whether a job's owner has died, judged by its pid where this process can see it and otherwise by
// its heartbeat.

import { statSync } from 'node:fs'

import { jobHeartbeat } from './job-heartbeat.ts'
import { observable } from './observable.ts'
import { alive } from './process-identity.ts'

/**
 * How long a heartbeat may go untouched before its owner counts as dead: several of the owner's
 * beats (Job), so a busy event loop isn't taken for a death.
 */
const STALE_MS = 30_000

type Owner = Readonly<{ pid: number; identity: string; namespace?: string }>

/**
 * Whether the owner of the job in `directory` has died. A pid namespace this process can't see
 * (a sandbox that died with its command) is judged by the job's heartbeat; a record that has none,
 * written before heartbeats were, never reads dead from there.
 */
export function ownerGone(directory: string, owner: Owner, now = Date.now()): boolean {
  if (observable(owner)) return !alive(owner.pid, owner.identity)
  try {
    const beat = statSync(jobHeartbeat(directory), { throwIfNoEntry: false })
    return beat !== undefined && now - beat.mtimeMs > STALE_MS
  } catch {
    // An unreadable heartbeat proves nothing.
    return false
  }
}
