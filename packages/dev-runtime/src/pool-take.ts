// Taking a grant of one pool: the queue a launch waits in, first come first served, under the
// pool's lock. What the launch runs inside (its parent's grant, an engine's memory claim) is given,
// never read from the environment: slots.ts reads it for the env-driven wrappers, admission.ts from
// the enclosing admission.

import { rmSync } from 'node:fs'
import { join } from 'node:path'

import type { Job } from './jobs.ts'
import { mutex } from './lock-dir.ts'
import { before, reap, recordRoot, sum, writeRecord, type SlotHolder } from './pool-record.ts'
import { checkDeadlock } from './slot-deadlock.ts'
import { capNote, claimUnderLock, holderRecord, ownedBy } from './slot-holder.ts'
import type { Pool } from './slot-pool.ts'
import { giveUpIfLate, waitReporter, type WaitReporter, type Waiter } from './slot-wait.ts'
import type { Workspace } from './workspace.ts'

const pollMs = 250

/** What a launch asks of one pool, and what it runs inside. */
export type GrantRequest = Readonly<{
  pool: Pool
  /** What its processes need of the pool, before any cap. */
  count: number
  operation: string
  /** The live grant of this pool its parent holds, whose `covers` it need not take again. */
  parent: SlotHolder | undefined
  /** It runs inside an engine's memory claim, which waits for nothing: it may not queue. */
  inClaim: boolean
  /** How long it waits in the queue before RESOURCE_BUSY (Infinity for however long). */
  waitMs: number
  /** It registers at once whatever the pool holds, over its size if need be (ADR 0005). */
  never: boolean
  /** The job marked waiting while it waits, and the log its wait notices go to. */
  job: Job | undefined
  log: () => string | undefined
  signal: AbortSignal | undefined
}>

/** A grant of one pool: its record's token, how long it queued, any note, and its release. */
export type PoolGrant = Readonly<{
  token: string
  waitedMs: number
  note: string | undefined
  /** Gives the grant to process `pid`, its record naming that process, held until it exits. */
  reown: (pid: number) => void
  release: () => void
}>

/** A launch in the queue: its pool, its record, its job and its notices. */
type Entry = Readonly<{
  ws: Workspace
  pool: Pool
  size: number
  source: string
  /** What the launch wants of the pool before any cap, and what its parent's grant covers of it. */
  count: number
  covered: number
  me: SlotHolder
  job: Job | undefined
  waitMs: number
  inClaim: boolean
  never: boolean
  say: WaitReporter
}>

/** Where a launch stands after a try: granted, or whether (and how) it has begun to wait. */
type QueueState = Readonly<{
  /** The launch's record: its place in the queue is the time it joined it, set under the lock. */
  me: SlotHolder
  granted: boolean
  waiting: boolean
  doneWaiting?: (() => void) | undefined
  /** When the wait began, and when it gives up (Infinity for never), by performance.now. */
  started: number
  deadline: number
  /** Polls in a row that found this launch the one to fail for a deadlock. */
  stalls: number
  /** Why it took less than it wants, once granted: it wants more than the whole pool. */
  note?: string | undefined
}>

/** The launch as its wait notices name it. */
const waiter = (entry: Entry, state: QueueState): Waiter => ({
  ws: entry.ws,
  me: state.me,
  wanted: entry.pool.wanted(state.me.slots),
  measure: { size: entry.size, amount: entry.pool.amount },
  deadline: state.deadline,
  inClaim: entry.inClaim,
})

/**
 * When a launch joins the queue, under the pool's lock: now, or just after the latest waiter when
 * the clock has not moved past it, so the queue's order is the order launches joined it.
 */
function joinTime(queue: readonly SlotHolder[]): string {
  const latest = Math.max(
    0,
    ...queue.map((w) => Date.parse(w.since)).filter((time) => Number.isFinite(time)),
  )
  return new Date(Math.max(Date.now(), latest + 1)).toISOString()
}

/** The first refusal: the launch joins the queue, marks its job and says what it waits behind. */
function startWaiting(
  entry: Entry,
  state: QueueState,
  holders: readonly SlotHolder[],
  ahead: readonly SlotHolder[],
): QueueState {
  const me = { ...state.me, since: joinTime(ahead) }
  writeRecord(join(entry.pool.directory, 'waiting', `${me.token}.json`), me)
  const doneWaiting = entry.job?.waitFor(me.slots, entry.pool.kind)
  const joined = { ...state, me, waiting: true, doneWaiting, stalls: 0 }
  entry.say(waiter(entry, joined), holders, ahead, performance.now())
  return joined
}

/**
 * A later refusal: the launch fails on a deadlock, and otherwise says again what it waits behind
 * when that is news.
 */
function keepWaiting(
  entry: Entry,
  state: QueueState,
  holders: readonly SlotHolder[],
  lists: Readonly<{ queue: readonly SlotHolder[]; ahead: readonly SlotHolder[] }>,
): QueueState {
  const measure = { ws: entry.ws, me: state.me, source: entry.source, size: entry.size }
  const stalls = checkDeadlock(
    { ...measure, amount: entry.pool.amount },
    holders,
    lists.queue,
    state.stalls,
  )
  entry.say(waiter(entry, state), holders, lists.ahead, performance.now())
  return { ...state, stalls }
}

/** Whether the free part of the pool, less what earlier waiters need, admits the launch now. */
function fits(
  entry: Entry,
  state: QueueState,
  seen: Readonly<{ holders: readonly SlotHolder[]; ahead: readonly SlotHolder[]; capped: boolean }>,
): boolean {
  if (entry.never) return true
  const { holders, ahead } = seen
  const free = entry.size - sum(holders, entry.size) - sum(ahead, entry.size)
  return (
    free >= state.me.slots &&
    // At a size of 0 nothing is free, so a capped claim runs alone only with no holder beside it.
    (!seen.capped || entry.size > 0 || holders.length === 0) &&
    (entry.pool.strict !== true || ahead.length === 0)
  )
}

/**
 * One try under the pool's lock: granted when the launch fits (fits), on the first try at any wait
 * and later only before the deadline; a refusal past the deadline fails RESOURCE_BUSY, and the
 * first other refusal puts the launch in the queue and marks its job. The lock itself is waited for
 * no later than the deadline.
 */
async function tryOnce(
  given: Entry,
  state: QueueState,
  signal: AbortSignal | undefined,
): Promise<QueueState> {
  const { directory } = given.pool
  const unlock = await mutex(join(directory, 'lock'), state.me.operation, signal, state.deadline)
  try {
    const holders = reap(join(directory, 'holders'), given.pool.unsized)
    const queue = reap(join(directory, 'waiting'), given.pool.unsized)
    const others = [...holders, ...queue.filter((w) => w.token !== state.me.token)]
    const claim = claimUnderLock(
      { ...given.pool, ...given, unsized: given.pool.unsized, budget: given.pool.budget },
      state.me,
      state.waiting,
      others,
    )
    const entry = { ...given, size: claim.size, source: claim.source, me: claim.me }
    const ahead = queue.filter(
      (w) => w.token !== claim.me.token && (!state.waiting || before(w, claim.me)),
    )
    const now = performance.now()
    const at = { ...state, me: claim.me }
    if (fits(entry, at, { holders, ahead, capped: claim.capped !== undefined })) {
      if (state.waiting && now >= state.deadline)
        giveUpIfLate(waiter(entry, at), holders, ahead, { now, ms: now - state.started })
      if (given.pool.root !== undefined) recordRoot(directory, given.pool.root)
      const since = new Date().toISOString()
      writeRecord(join(directory, 'holders', `${claim.me.token}.json`), { ...claim.me, since })
      return { ...at, me: { ...claim.me, since }, granted: true, note: claim.capped }
    }
    giveUpIfLate(waiter(entry, at), holders, ahead, { now, ms: now - state.started })
    if (!state.waiting) return startWaiting(entry, at, holders, ahead)
    return keepWaiting(entry, at, holders, { queue, ahead })
  } finally {
    unlock()
  }
}

/**
 * Tries until the launch is granted, leaving the queue however it ends; its granted record, how
 * long it waited, and its grant's note.
 */
async function queueFor(
  entry: Entry,
  signal: AbortSignal | undefined,
): Promise<{ me: SlotHolder; waitedMs: number; note: string | undefined }> {
  const started = performance.now()
  let state: QueueState = {
    me: entry.me,
    granted: false,
    waiting: false,
    stalls: 0,
    started,
    deadline: started + entry.waitMs,
  }
  try {
    for (;;) {
      state = await tryOnce(entry, state, signal)
      if (state.granted) break
      // Wake at the deadline rather than a poll past it, so a short wait fails on time.
      await Bun.sleep(Math.max(1, Math.min(pollMs, state.deadline - performance.now())))
    }
  } finally {
    if (state.waiting)
      rmSync(join(entry.pool.directory, 'waiting', `${entry.me.token}.json`), { force: true })
    state.doneWaiting?.()
  }
  const waitedMs = state.waiting ? performance.now() - started : 0
  return { me: state.me, waitedMs, note: state.note }
}

/** The grant of a launch its parent's grant covers whole: no record of its own. */
const coveredGrant = (parent: SlotHolder, note: string | undefined): PoolGrant => ({
  token: parent.token,
  waitedMs: 0,
  note,
  reown: () => {},
  release: () => {},
})

/**
 * Takes `request.count` of `request.pool` (capped at its size, with a note), waiting in its queue
 * while too few are free, unless it runs inside a memory claim (fails RESOURCE_BUSY at once) or
 * registers whatever the pool holds (`never`). A launch inside a parent's grant takes only what
 * that grant does not cover. When every holder waits on a nested launch that can't fit, the latest
 * such launch fails SLOTS_DEADLOCK rather than wait forever.
 */
export async function takeGrant(ws: Workspace, request: GrantRequest): Promise<PoolGrant> {
  const { pool, count, parent, job } = request
  const need = Math.min(count, pool.size)
  const covered = parent?.covers ?? 0
  const capped = count > pool.size ? capNote(request.operation, count, pool) : undefined
  if (parent && need <= covered) return coveredGrant(parent, capped)
  const me = {
    ...holderRecord(ws, request.operation, { extra: need - covered, need, job, parent }),
    ...(pool.limit === undefined ? {} : { limit: pool.limit }),
  }
  const { inClaim, never } = request
  const granted = await queueFor(
    {
      ws,
      pool,
      size: pool.size,
      source: pool.source,
      count,
      covered,
      me,
      job,
      waitMs: inClaim && !never ? 0 : request.waitMs,
      inClaim,
      never,
      say: waitReporter(request.log),
    },
    request.signal,
  )
  const path = join(pool.directory, 'holders', `${me.token}.json`)
  return {
    token: me.token,
    waitedMs: granted.waitedMs,
    note: granted.note,
    reown: (pid) => {
      writeRecord(path, ownedBy(granted.me, pid))
    },
    release: () => {
      rmSync(path, { force: true })
    },
  }
}
