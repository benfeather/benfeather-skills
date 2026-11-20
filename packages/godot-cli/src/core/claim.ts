// Taking the checkout lease: one exclusive operation at a time per checkout, its waiters served in
// the order they asked, each wait saying what it waits behind. Built on dev-runtime's lock
// directories.

import { mkdirSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'

import {
  holderGone,
  holdRecord,
  isStale,
  newOwner,
  readOwner,
  recoverLock,
  releaseLock,
  takeLock,
  ToolError,
  type LockOwner,
} from 'dev-runtime'

import { handedOver } from './handed-over.ts'
import type { HeldLease } from './held-lease.ts'
import { ownerNotice } from './lease-owner.ts'

type Owner = LockOwner

/**
 * A waiter's place in line for a lease: a file in `<lease>.queue/` named for when it joined, so the
 * lease goes to its waiters in the order they asked, not to whichever polls first.
 */
function ticketFor(directory: string, owner: Owner): string {
  return join(`${directory}.queue`, `${String(Date.now()).padStart(15, '0')}-${owner.token}.json`)
}

/**
 * Whether a ticket is first in line, dropping the tickets of waiters that died waiting (holderGone,
 * by the ticket's own heartbeat).
 */
function isFirstInLine(ticket: string): boolean {
  const line = join(ticket, '..')
  for (const name of readdirSync(line).toSorted()) {
    const path = join(line, name)
    if (path === ticket) return true
    if (!name.endsWith('.json')) continue
    const waiter = readOwner(path, '')
    if (waiter !== undefined && !holderGone(path, waiter)) return false
    rmSync(path, { force: true })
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
  console.error(`${command}: waiting ${more} for the checkout lease, which ${holder} holds${idle}`)
  return owner.token
}

const keepHeld = () => {}

/**
 * How long a lease set down for the GPU waits to be taken back before it fails naming the holder:
 * the holder waits for no GPU, so it ends, unless a lock cycle the GPU turn missed holds it; this
 * backstop turns that hang into an error. Long, as the holder may be a full gate.
 */
const takeBackWaitMs = 30 * 60_000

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
      handover: {},
      release: keepHeld,
      setDown: keepHeld,
      takeBack: () => Promise.resolve(),
    }
  const owner = newOwner(command)
  const ticket = ticketFor(directory, owner)
  const wait = async (place: string, options: WaitOptions) => {
    holdRecord(place, owner)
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
    handover: { GODOT_DEV_LEASE_HELD: owner.token },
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
        if (!(error instanceof ToolError) || error.code !== 'RESOURCE_BUSY') throw error
        const current = readOwner(directory)
        throw new ToolError(
          'RESOURCE_BUSY',
          `${command} took its turn on the GPU but could not take its checkout lease back within ${backstop >= 60_000 ? `${Math.round(backstop / 60_000)} min` : `${backstop / 1000} s`}: ${ownerNotice(current, directory).holds}. Most likely that holder is a long run (a gate, a long job): run ${command} again once it ends. Should it instead be waiting on this run, a lock cycle, cancel one of the two (job cancel).`,
          current ?? null,
          { retryable: true },
        )
      }
      held = true
    },
  }
}

/**
 * What a holder does when a waiter that judged it dead takes its lease (its owner.json went
 * unbeaten, as a stalled holder's can): it ends its run as SIGTERM would (runCancellation), so two
 * runs never share the checkout.
 */
function lost(command: string): () => void {
  return () => {
    console.error(
      `${command} lost the checkout lease: another run judged it dead and took it, so ${command} stops; run it again.`,
    )
    process.kill(process.pid, 'SIGTERM')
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
    if (isFirstInLine(ticket) && takeLock(directory, owner, lost(command))) return
    const current = readOwner(directory)
    if (isStale(directory, current)) {
      recoverLock(directory, current)
      continue
    }
    if (Date.now() >= deadline) {
      const notice = ownerNotice(current, directory)
      throw new ToolError(
        'RESOURCE_BUSY',
        `${command} failed and did nothing: ${notice.holds}, and it was not freed within ${Math.round(waitMs / 1000)} s. ${notice.advice}, then run ${command} again; a checkout runs one such operation at a time, so for runs at once use a worktree each, or queue this one behind with job start.`,
        current ?? null,
        { retryable: true },
      )
    }
    if (waitMs > 5000 && current && announced !== current.token)
      announced = announce(command, deadline, { owner: current, directory, meanwhile })
    await Bun.sleep(50)
  }
}
