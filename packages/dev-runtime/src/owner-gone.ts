// Whether a job's owner has died, judged by its pid where this process can see it and otherwise by
// its heartbeat.

import { jobHeartbeat } from './job-heartbeat.ts'
import { observable } from './observable.ts'
import { alive } from './process-identity.ts'
import { staleHeartbeat } from './stale-heartbeat.ts'

/**
 * Whether the owner of the job in `directory` has died. A pid namespace this process can't see (a
 * sandbox that died with its command) is judged by the job's heartbeat; a record that has none,
 * written before heartbeats were, never reads dead from there.
 */
export function ownerGone(
  directory: string,
  owner: Readonly<{ pid: number; identity: string; namespace?: string }>,
  now = Date.now(),
): boolean {
  if (observable(owner)) return !alive(owner.pid, owner.identity)
  return staleHeartbeat(jobHeartbeat(directory), now)
}
