// Whether a job's owner has died, judged by its pid where this process can see it and otherwise by
// its heartbeat.

import { holderGone } from './holder-gone.ts'
import { jobHeartbeat } from './job-heartbeat.ts'

/**
 * Whether the owner of the job in `directory` has died (holderGone), its heartbeat the job's. A
 * reader that has only just looked, such as a fresh `job status`, can't yet call a foreign owner
 * dead: that takes a watch of staleMs.
 */
export function ownerGone(
  directory: string,
  owner: Readonly<{ pid: number; identity: string; namespace?: string }>,
  now = performance.now(),
): boolean {
  return holderGone(jobHeartbeat(directory), owner, now)
}
