// Whether a job's owner has died, judged by its pid where this process can see it and otherwise by
// its heartbeat.

import { holderGone } from './holder-gone.ts'
import { jobHeartbeat } from './job-heartbeat.ts'

/**
 * Whether the owner of the job in `directory` has died (holderGone), its heartbeat the job's. A
 * reader that looks once (`glance`), such as `job status`, also judges a foreign owner at that one
 * look.
 * @param directory - The job's folder.
 * @param owner - The owner's pid, identity and namespace.
 * @param look - How the reader looks.
 * @returns Whether the owner has died.
 */
export function ownerGone(
  directory: string,
  owner: Readonly<{ pid: number; identity: string; namespace?: string }>,
  look: Readonly<{ glance?: boolean }> = {},
): boolean {
  return holderGone(jobHeartbeat(directory), owner, look)
}
