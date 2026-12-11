// Who holds a checkout lease and what to do about it, for the lease's messages.

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import type { LockOwner } from '@benfeather-skills/engine-runtime'
import { z } from 'zod'

type Owner = LockOwner

/**
 * The running job a lease's holder runs (its process and operation), newest first, so a message can
 * say which job to wait on. The checkout lease lives in <state>/locks/, its jobs in <state>/jobs/.
 * @param directory - The directory.
 * @param owner - The owner.
 * @returns The running job a lease's holder runs.
 */
function holderJob(directory: string, owner: Owner): string | null {
  const jobs = join(directory, '../../jobs')
  if (!existsSync(jobs)) return null
  return (
    readdirSync(jobs)
      .toSorted()
      .toReversed()
      .find((id) => runsFor(join(jobs, id, 'job.json'), owner)) ?? null
  )
}

/**
 * Whether the job whose record is `path` runs, in the owner's process, the owner's command.
 * @param path - The path.
 * @param owner - The owner.
 * @returns Whether the job whose record is `path` runs, in the owner's process, the owner's
 *   command.
 */
function runsFor(path: string, owner: Owner): boolean {
  try {
    const job = z
      .object({ operation: z.string(), state: z.string(), pid: z.number() })
      .parse(JSON.parse(readFileSync(path, 'utf8')))
    // A commit hook's gate holds it as "git commit's gate (verify)".
    const runs = [job.operation, `git commit's gate (${job.operation})`].includes(owner.command)
    return job.state === 'running' && job.pid === owner.pid && runs
  } catch {
    // A job being written or pruned.
    return false
  }
}

/**
 * Who holds a lease, for messages: its command, pid, start and job, or the lease's path alone.
 * @param owner - The owner.
 * @param directory - The directory.
 * @returns Who holds a lease, for messages.
 */
function describeOwner(owner: Owner | undefined, directory: string): string {
  if (!owner) return `another command holds the lease ${directory}`
  const job = holderJob(directory, owner)
  const named = job !== null && job !== '' ? `, job ${job}` : ''
  return `${owner.command} (pid ${owner.pid}, since ${owner.startedAt}${named}) holds the lease ${directory}`
}

/**
 * What to do about a holder: wait on its job by id when it runs one.
 * @param owner - The owner.
 * @param directory - The directory.
 * @returns What to do about a holder.
 */
function waitAdvice(owner: Owner | undefined, directory: string): string {
  const job = owner === undefined ? null : holderJob(directory, owner)
  return job !== null && job !== ''
    ? `Wait for it with godot-cli job wait ${job}`
    : 'Wait for that to finish (job list shows a running job; job wait waits on it)'
}

/**
 * A lease's holder for messages: `holds` says who holds the lease (describeOwner), `advice` what to
 * do about it (waitAdvice).
 * @param owner - The owner.
 * @param directory - The directory.
 * @returns A lease's holder for messages.
 */
export function ownerNotice(
  owner: LockOwner | undefined,
  directory: string,
): Readonly<{ holds: string; advice: string }> {
  return { holds: describeOwner(owner, directory), advice: waitAdvice(owner, directory) }
}
