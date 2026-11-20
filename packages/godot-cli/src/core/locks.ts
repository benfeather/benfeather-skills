// The checkout lease: one exclusive operation at a time per checkout, its waiters served in the
// order they asked, and messages naming the holder and its job. Built on dev-runtime's lock
// directories.

import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'

import {
  alive,
  atomicJson,
  isStale,
  newOwner,
  readOwner,
  recoverLock,
  releaseLock,
  takeLock,
  ToolError,
  type LockOwner,
} from 'dev-runtime'

type Owner = LockOwner

/**
 * The running job a lease's holder runs (its process and operation), newest first, so a message can
 * say which job to wait on. The checkout lease lives in <state>/locks/, its jobs in <state>/jobs/.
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

/** Whether the job whose record is `path` runs, in the owner's process, the owner's command. */
function runsFor(path: string, owner: Owner): boolean {
  try {
    const job = JSON.parse(readFileSync(path, 'utf8')) as {
      operation: string
      state: string
      pid: number
    }
    // A commit hook's gate holds it as "git commit's gate (verify)".
    const runs = [job.operation, `git commit's gate (${job.operation})`].includes(owner.command)
    return job.state === 'running' && job.pid === owner.pid && runs
  } catch {
    // A job being written or pruned.
    return false
  }
}

/** Who holds a lease, for messages: its command, pid, start and job, or the lease's path alone. */
function describeOwner(owner: Owner | undefined, directory: string): string {
  if (!owner) return `another command holds the lease ${directory}`
  const job = holderJob(directory, owner)
  const named = job !== null && job !== '' ? `, job ${job}` : ''
  return `${owner.command} (pid ${owner.pid}, since ${owner.startedAt}${named}) holds the lease ${directory}`
}

/** What to do about a holder: wait on its job by id when it runs one. */
function waitAdvice(owner: Owner | undefined, directory: string): string {
  const job = owner === undefined ? null : holderJob(directory, owner)
  return job !== null && job !== ''
    ? `Wait for it with godot-dev job wait ${job}`
    : 'Wait for that to finish (job list shows a running job; job wait waits on it)'
}

/**
 * A waiter's place in line for a lease: a file in `<lease>.queue/` named for when it joined, so the
 * lease goes to its waiters in the order they asked, not to whichever polls first.
 */
function joinLine(directory: string, owner: Owner): string {
  const ticket = join(
    `${directory}.queue`,
    `${String(Date.now()).padStart(15, '0')}-${owner.token}.json`,
  )
  atomicJson(ticket, owner)
  return ticket
}

/** Whether a ticket is first in line, dropping the tickets of waiters that died waiting. */
function isFirstInLine(ticket: string): boolean {
  const line = join(ticket, '..')
  for (const name of readdirSync(line).toSorted()) {
    const path = join(line, name)
    if (path === ticket) return true
    if (!name.endsWith('.json')) continue
    const waiter = readOwner(path, '')
    if (waiter !== undefined && alive(waiter.pid, waiter.identity)) return false
    rmSync(path, { force: true })
  }
  return true
}

/** The current holder of a lease, described for a message, or null when it is free. */
export function leaseHolder(directory: string): string | null {
  return existsSync(directory) ? describeOwner(readOwner(directory), directory) : null
}

// A long wait says what it waits behind, and again when another holder takes the lease, so it is
// not mistaken for a hang.
function announce(command: string, deadline: number, owner: Owner, directory: string): string {
  const holder = describeOwner(owner, directory).replace(/ holds the lease .*$/u, '')
  const more = Number.isFinite(deadline)
    ? `up to ${Math.max(0, Math.round((deadline - Date.now()) / 1000))} s more`
    : 'its turn'
  console.error(`${command}: waiting ${more} for the checkout lease, which ${holder} holds`)
  return owner.token
}

/**
 * The environment that hands this process's lease on `directory` to a child it runs, so the child's
 * own claim of it (a merge's fresh `editor refresh`) passes rather than waits on its parent.
 */
export function leaseHandover(directory: string): Record<string, string> {
  const owner = readOwner(directory)
  return owner?.pid === process.pid ? { GODOT_DEV_LEASE_HELD: owner.token } : {}
}

/** Whether this process's parent holds the lease and handed it over (leaseHandover). */
function handedOver(directory: string): boolean {
  const held = process.env['GODOT_DEV_LEASE_HELD']
  return held !== undefined && held !== '' && readOwner(directory)?.token === held
}

/**
 * Takes the checkout lease at `directory` for `command`, waiting in line up to `waitMs` (Infinity
 * for a queued job), else RESOURCE_BUSY naming the holder. Returns its release.
 */
export async function lease(
  directory: string,
  command: string,
  signal?: AbortSignal,
  waitMs = 0,
): Promise<() => void> {
  mkdirSync(join(directory, '..'), { recursive: true })
  if (handedOver(directory)) return () => {}
  const owner = newOwner(command)
  const ticket = joinLine(directory, owner)
  try {
    return await waitInLine(directory, owner, ticket, { waitMs, signal })
  } finally {
    rmSync(ticket, { force: true })
  }
}

/**
 * Takes the lease once the ticket is first in line and the lease is free, within waitMs (Infinity
 * for a job queued to wait its turn).
 */
async function waitInLine(
  directory: string,
  owner: Owner,
  ticket: string,
  { waitMs, signal }: Readonly<{ waitMs: number; signal?: AbortSignal | undefined }>,
): Promise<() => void> {
  const { command } = owner
  const deadline = Date.now() + waitMs
  let announced: string | undefined
  for (;;) {
    signal?.throwIfAborted()
    if (isFirstInLine(ticket) && takeLock(directory, owner))
      return () => {
        releaseLock(directory, owner.token)
      }
    const current = readOwner(directory)
    if (isStale(directory, current)) {
      recoverLock(directory)
      continue
    }
    if (Date.now() >= deadline)
      throw new ToolError(
        'RESOURCE_BUSY',
        `${command} failed and did nothing: ${describeOwner(current, directory)}, and it was not freed within ${Math.round(waitMs / 1000)} s. ${waitAdvice(current, directory)}, then run ${command} again; a checkout runs one such operation at a time, so for runs at once use a worktree each, or queue this one behind with job start.`,
        current ?? null,
        { retryable: true },
      )
    if (waitMs > 5000 && current && announced !== current.token)
      announced = announce(command, deadline, current, directory)
    await Bun.sleep(50)
  }
}
