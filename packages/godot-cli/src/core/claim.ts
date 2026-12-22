// Taking the checkout lease: one exclusive operation at a time per checkout, its waiters served in
// the order they asked, each wait saying what it waits behind. Built on engine-runtime's lock
// directories.

import { existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'

import {
  enclosingAdmission,
  forgetVanishedWatches,
  holderGone,
  holdRecord,
  isStale,
  leaving,
  localMachine,
  newOwner,
  nextLook,
  ownerOf,
  readOwner,
  reapRecord,
  recoverLock,
  refusalError,
  releaseLock,
  takeLock,
  ToolError,
  type LockOwner,
  ownEnv,
} from '@benfeather-skills/engine-runtime'

import { stateFolder } from './context.ts'
import type { HeldLease } from './held-lease.ts'
import { ownerNotice } from './lease-owner.ts'

type Owner = LockOwner

/**
 * A waiter's place in line for a lease: a file in `<lease>.queue/` named for when it joined, so the
 * lease goes to its waiters in the order they asked, not to whichever polls first.
 * @param directory - The directory.
 * @param owner - The owner.
 * @returns A waiter's place in line for a lease.
 */
function ticketFor(directory: string, owner: Owner): string {
  return join(`${directory}.queue`, `${String(Date.now()).padStart(15, '0')}-${owner.token}.json`)
}

/**
 * Whether a ticket is first in line (for no ticket, whether the line is empty), dropping the
 * tickets of waiters that died waiting (holderGone, by the ticket's own heartbeat), and the watches
 * of tickets gone from the line.
 * @param line - The line.
 * @param ticket - The ticket.
 * @returns Whether a ticket is first in line.
 */
function isFirstInLine(line: string, ticket: string | undefined): boolean {
  if (!existsSync(line)) return true
  const names = readdirSync(line).toSorted()
  forgetVanishedWatches(line, names)
  for (const name of names) {
    const path = join(line, name)
    if (path === ticket) return true
    if (!name.endsWith('.json')) continue
    const waiter = readOwner(path, '')
    if (waiter !== undefined && !holderGone(path, waiter)) return false
    reapRecord(path)
  }
  return true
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
  const holder = ownerNotice(owner, directory).holds.replace(/ holds the lease .*$/u, '')
  const more = Number.isFinite(deadline)
    ? `up to ${Math.max(0, Math.round((deadline - Date.now()) / 1000))} s more`
    : 'its turn'
  const idle = meanwhile === undefined ? '' : `; ${meanwhile}`
  // oxlint-disable-next-line eslint/no-console -- a lease wait's notice goes to stderr, which callers and tests read
  console.error(`${command}: waiting ${more} for the checkout lease, which ${holder} holds${idle}`)
  return owner.token
}

const keepHeld = () => {}

/**
 * How long a lease set down for the GPU or an engine waits to be taken back before it fails naming
 * the holder: this run then holds at most the GPU, for which the holder never waits, so it ends,
 * unless a lock cycle the turn missed holds it; this
 * backstop turns that hang into an error. Long, as the holder may be a full gate.
 */
const takeBackWaitMs = 30 * 60_000

/**
 * What this process runs inside, as its parent handed it down (ENGINE_RUNTIME_ADMISSION): whether that
 * admission holds the lease at `directory` (its checkout's), and whether it holds engine slots or
 * memory, which wait for nothing.
 * @param directory - The directory.
 * @returns What this process runs inside, as its parent handed it down.
 */
function inherited(directory: string): { handedOver: boolean; inClaim: boolean } {
  const enclosing = enclosingAdmission({ env: ownEnv(), machine: localMachine() })
  if (enclosing === undefined) return { handedOver: false, inClaim: false }
  const own = join(stateFolder(enclosing.checkout), 'locks', 'workspace')
  return { handedOver: enclosing.lease && own === resolve(directory), inClaim: enclosing.engines }
}

/**
 * Takes the checkout lease as `lease` does, returning it whole (HeldLease). A lease the admission
 * this process runs inside holds (an exclusive operation's, handed to the godot-cli commands it
 * starts) is taken as handed over, and never let go. Inside an engine's memory claim, which waits
 * for nothing, it takes a free lease with nobody in line or fails RESOURCE_BUSY at once, joining no
 * queue, so a claim never waits on a lease.
 * @param directory - The directory.
 * @param command - The command.
 * @param signal - Cancels it.
 * @param waitMs - The wait ms.
 * @returns The held lease.
 */
export async function claim(
  directory: string,
  command: string,
  signal?: AbortSignal,
  waitMs = 0,
): Promise<HeldLease> {
  mkdirSync(join(directory, '..'), { recursive: true })
  const { handedOver, inClaim } = inherited(directory)
  if (handedOver)
    return {
      handedOver: true,
      lost: new AbortController().signal,
      release: keepHeld,
      setDown: keepHeld,
      takeBack: () => Promise.resolve(),
    }
  const owner = newOwner(command)
  const ticket = ticketFor(directory, owner)
  const lease = new AbortController()
  const onLost = lost(directory, owner, lease)
  const wait = (place: string, options: Omit<WaitOptions, 'onLost' | 'inClaim'>) =>
    queueAt(directory, owner, place, { ...options, onLost, inClaim })
  await wait(ticket, { waitMs, signal })
  let held = true
  const setDown = () => {
    if (held) releaseLock(directory, owner.token)
    held = false
  }
  return {
    handedOver: false,
    lost: lease.signal,
    release: setDown,
    setDown,
    takeBack: async ({ signal: stop, meanwhile, waitMs: backstop = takeBackWaitMs } = {}) => {
      if (held) return
      // The first take's time, older than every live waiter's, puts it first in line; the second
      // dash sorts it before a waiter's token that joined in the same millisecond.
      const back = ticket.replace(/-(?=[^/]*$)/u, '--')
      try {
        await wait(back, { waitMs: backstop, signal: stop, meanwhile })
      } catch (error) {
        if (!(error instanceof ToolError) || error.code !== 'RESOURCE_BUSY' || inClaim) throw error
        const current = readOwner(directory)
        const within =
          backstop >= 60_000 ? `${Math.round(backstop / 60_000)} min` : `${backstop / 1000} s`
        throw busy(
          { current, directory },
          `${command} took its turn on the machine but could not take its checkout lease back within ${within}: ${ownerNotice(current, directory).holds}.`,
          `Most likely that holder is a long run (a gate, a long job): run ${command} again once it ends. Should it instead be waiting on this run, a lock cycle, cancel one of the two (job cancel).`,
        )
      }
      held = true
    },
  }
}

/**
 * What a holder does when a waiter that judged it dead takes its lease (its owner.json went
 * unbeaten, as a stalled holder's can), or its beat fails for as long: aborts the lease's `lost`
 * signal with LEASE_LOST, naming the taker, so its run stops and two runs never share the
 * checkout.
 * @param directory - The directory.
 * @param owner - The owner.
 * @param lease - The lease.
 * @returns What a holder does when a waiter that judged it dead takes its lease.
 */
function lost(directory: string, owner: Owner, lease: AbortController): () => void {
  return () => {
    const { command } = owner
    const taker = readOwner(directory)
    const why =
      taker === undefined || taker.token === owner.token
        ? 'its heartbeat could not be kept, so waiters may judge it dead and take it'
        : `another run judged it dead and took it: ${ownerNotice(taker, directory).holds}`
    lease.abort(
      new ToolError(
        'LEASE_LOST',
        `${command} lost the checkout lease and stopped: ${why}. Run ${command} again.`,
        taker ?? null,
        { retryable: true },
      ),
    )
  }
}

/**
 * Waits in line at `place` for the lease, leaving the line however it ends; inside a memory claim,
 * takes no place in line and tries once.
 * @param directory - The directory.
 * @param owner - The owner.
 * @param place - The place.
 * @param options - Its options.
 */
async function queueAt(
  directory: string,
  owner: Owner,
  place: string,
  options: WaitOptions,
): Promise<void> {
  if (options.inClaim) {
    await waitInLine(directory, owner, undefined, { ...options, waitMs: 0 })
    return
  }
  holdRecord(place, owner)
  try {
    await waitInLine(directory, owner, place, options)
  } finally {
    rmSync(place, { force: true })
  }
}

/**
 * Why a launch could not take the lease: inside a memory claim, at once; otherwise once its wait
 * ran out, naming the holder.
 * @param owner - The owner.
 * @param directory - The directory.
 * @param current - The current.
 * @param options - Its options.
 * @param options.waitMs - The wait ms.
 * @param options.inClaim - The in claim.
 * @returns Why a launch could not take the lease.
 */
function refusal(
  owner: Owner,
  directory: string,
  current: Owner | undefined,
  { waitMs, inClaim }: Readonly<{ waitMs: number; inClaim: boolean }>,
): ToolError {
  const { command } = owner
  const notice = ownerNotice(current, directory)
  if (inClaim)
    return busy(
      { current, directory },
      `${command} failed and did nothing: it runs inside an engine run's memory claim, which waits for nothing, so it may not wait for the checkout lease, and ${current ? notice.holds : 'other launches are queued for it'}.`,
      `Run ${command} outside that engine run, or in a worktree of its own.`,
    )
  return busy(
    { current, directory },
    `${command} failed and did nothing: ${notice.holds}, and it was not freed within ${Math.round(waitMs / 1000)} s.`,
    `${notice.advice}, then run ${command} again; a checkout runs one such operation at a time, so for runs at once use a worktree each, or queue this one behind with job start.`,
  )
}

/**
 * The checkout lease refused, retryable: `why`, then `instead`, naming its holder `current` (with
 * its owner's fields, which readers before admission read).
 * @param options - Its options.
 * @param options.current - The current.
 * @param options.directory - The directory.
 * @param why - Why.
 * @param instead - The instead.
 * @returns The checkout lease refused, retryable.
 */
function busy(
  { current, directory }: Readonly<{ current: Owner | undefined; directory: string }>,
  why: string,
  instead: string,
): ToolError {
  const heldBy = current === undefined ? [] : [ownerOf(current, directory)]
  return refusalError(
    'RESOURCE_BUSY',
    `${why} ${instead}`,
    { refused: 'the checkout lease', heldBy, instead },
    { ...(current === undefined ? {} : { legacy: current }), retryable: true },
  )
}

type WaitOptions = Readonly<{
  waitMs: number
  onLost: () => void
  /** It runs inside an engine's memory claim: it holds no ticket, and fails without waiting. */
  inClaim: boolean
  signal?: AbortSignal | undefined
  meanwhile?: string | undefined
}>

/**
 * Takes the lease for `owner` when `ticket` is first in line and the lease is free, a stale
 * holder's recovered first and the lease tried again at once. A recovery another waiter holds
 * leaves it as it is, so a wait still ends at its deadline.
 * @param directory - The directory.
 * @param owner - The owner.
 * @param ticket - The ticket.
 * @param onLost - The on lost.
 * @returns Whether it does.
 */
function takeTurn(
  directory: string,
  owner: Owner,
  ticket: string | undefined,
  onLost: () => void,
): boolean {
  const take = () =>
    isFirstInLine(`${directory}.queue`, ticket) && takeLock(directory, owner, onLost)
  if (take()) return true
  const stale = readOwner(directory)
  if (!isStale(directory, stale)) return false
  recoverLock(directory, stale)
  return take()
}

/** How seldom a waiter looks at the lease when it is never let go: its holder may have died. */
const slowestMs = 100

/**
 * Takes the lease for `owner` once the ticket is first in line and the lease is free, within waitMs
 * (Infinity for a job queued to wait its turn).
 * @param directory - The directory.
 * @param owner - The owner.
 * @param ticket - The ticket.
 * @param waitOptions - The wait options.
 * @param waitOptions.waitMs - The wait ms.
 * @param waitOptions.signal - Cancels it.
 * @param waitOptions.meanwhile - The meanwhile.
 * @param waitOptions.onLost - The on lost.
 * @param waitOptions.inClaim - The in claim.
 */
async function waitInLine(
  directory: string,
  owner: Owner,
  ticket: string | undefined,
  { waitMs, signal, meanwhile, onLost, inClaim }: WaitOptions,
): Promise<void> {
  const { command } = owner
  const deadline = Date.now() + waitMs
  let announced: string | undefined
  // Its line needs no watch: the lease let go is what a waiter goes on at, and only the first may.
  using looks = nextLook({
    slowestMs,
    watched: [leaving(dirname(directory), basename(directory))],
    signal,
  })
  for (;;) {
    signal?.throwIfAborted()
    if (takeTurn(directory, owner, ticket, onLost)) return
    const current = readOwner(directory)
    if (Date.now() >= deadline) throw refusal(owner, directory, current, { waitMs, inClaim })
    if (waitMs > 5000 && current && announced !== current.token)
      announced = announce(command, deadline, { owner: current, directory, meanwhile })
    // oxlint-disable-next-line eslint/no-await-in-loop -- a poll: each look follows the last
    await looks.again(deadline - Date.now())
  }
}
