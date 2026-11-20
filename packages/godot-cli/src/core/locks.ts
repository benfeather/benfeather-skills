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
function ticketFor(directory: string, owner: Owner): string {
  return join(`${directory}.queue`, `${String(Date.now()).padStart(15, '0')}-${owner.token}.json`)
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
function announce(
  command: string,
  deadline: number,
  {
    owner,
    directory,
    meanwhile,
  }: Readonly<{ owner: Owner; directory: string; meanwhile?: string | undefined }>,
): string {
  const holder = describeOwner(owner, directory).replace(/ holds the lease .*$/u, '')
  const more = Number.isFinite(deadline)
    ? `up to ${Math.max(0, Math.round((deadline - Date.now()) / 1000))} s more`
    : 'its turn'
  const idle = meanwhile === undefined ? '' : `; ${meanwhile}`
  console.error(`${command}: waiting ${more} for the checkout lease, which ${holder} holds${idle}`)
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
 * A checkout lease this process holds. `release` lets it go for good, at the operation's end;
 * `setDown` lets it go while the holder waits on something slower, so the checkout's other
 * operations run meanwhile, and `takeBack` takes it again at its first take's place in line, the
 * front, so it waits only for whoever holds it now, however long that takes, saying what sits idle
 * `meanwhile`. A lease handed over by a parent (leaseHandover, `handedOver`) is the parent's: this
 * process never lets it go, so release, setDown and takeBack leave it held.
 */
export interface HeldLease {
  readonly handedOver: boolean
  readonly release: () => void
  readonly setDown: () => void
  readonly takeBack: (
    options?: Readonly<{ signal?: AbortSignal | undefined; meanwhile?: string }>,
  ) => Promise<void>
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
  return (await claim(directory, command, signal, waitMs)).release
}

const keepHeld = () => {}

/** Takes the checkout lease as `lease` does, returning it whole (HeldLease). */
export async function claim(
  directory: string,
  command: string,
  signal?: AbortSignal,
  waitMs = 0,
): Promise<HeldLease> {
  mkdirSync(join(directory, '..'), { recursive: true })
  if (handedOver(directory))
    return {
      handedOver: true,
      release: keepHeld,
      setDown: keepHeld,
      takeBack: () => Promise.resolve(),
    }
  const owner = newOwner(command)
  const ticket = ticketFor(directory, owner)
  const wait = async (place: string, options: WaitOptions) => {
    atomicJson(place, owner)
    try {
      await waitInLine(directory, owner, place, options)
    } finally {
      rmSync(place, { force: true })
    }
  }
  await wait(ticket, { waitMs, signal })
  let held = true
  const setDown = () => {
    if (held) releaseLock(directory, owner.token)
    held = false
  }
  return {
    handedOver: false,
    release: setDown,
    setDown,
    takeBack: async ({ signal: stop, meanwhile } = {}) => {
      if (held) return
      // The first take's time, older than every live waiter's, puts it first in line; the second
      // dash sorts it before a waiter's token that joined in the same millisecond.
      const back = ticket.replace(/-(?=[^/]*$)/u, '--')
      await wait(back, { waitMs: Number.POSITIVE_INFINITY, signal: stop, meanwhile })
      held = true
    },
  }
}

type WaitOptions = Readonly<{
  waitMs: number
  signal?: AbortSignal | undefined
  meanwhile?: string | undefined
}>

/**
 * Takes the lease for `owner` once the ticket is first in line and the lease is free, within waitMs
 * (Infinity for a job queued to wait its turn).
 */
async function waitInLine(
  directory: string,
  owner: Owner,
  ticket: string,
  { waitMs, signal, meanwhile }: WaitOptions,
): Promise<void> {
  const { command } = owner
  const deadline = Date.now() + waitMs
  let announced: string | undefined
  for (;;) {
    signal?.throwIfAborted()
    if (isFirstInLine(ticket) && takeLock(directory, owner)) return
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
      announced = announce(command, deadline, { owner: current, directory, meanwhile })
    await Bun.sleep(50)
  }
}
