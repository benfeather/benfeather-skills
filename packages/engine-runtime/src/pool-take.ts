// Taking a grant of one pool: the queue a launch waits in, first come first served, under the
// pool's lock. What the launch runs inside (its parent's grant, an engine's memory claim) is given,
// never read from the environment: slots.ts reads it for the env-driven wrappers, admission.ts from
// the enclosing admission.

import { join } from 'node:path'

import type { Job } from './jobs.ts'
import { mutex } from './lock-dir.ts'
import { poolFolder, type PoolFolder } from './pool-folder.ts'
import { queuedBefore } from './queued-before.ts'
import { capNote, claimUnderLock, holderRecord, ownedBy, type SlotHolder } from './slot-holder.ts'
import type { Pool } from './slot-pool.ts'
import {
  giveUpIfLate,
  lookAtQueue,
  refuseEndlessWait,
  startWait,
  waitReporter,
  type WaitClock,
  type WaitReporter,
  type Waiter,
} from './slot-wait.ts'
import { totalHeld } from './total-held.ts'
import type { Workspace } from './workspace.ts'

/** How seldom a queued launch looks for room when no record leaves the pool: its holder may die. */
const pollMs = 300

/**
 * How much later each launch in the queue looks than the one ahead of it when a record leaves: the
 * first is the one it may let in, and the pool's lock is then free for it.
 */
const turnMs = 10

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
  /**
   * It is the player's launch (ENGINE_RUNTIME_PLAYER=1), which never waits for agents: granted at
   * once, whatever the pool holds and whoever queues, its record counted against the pool.
   */
  player?: boolean | undefined
  /** Its process stays open until somebody closes it, so nothing queues behind it. */
  lasting?: boolean | undefined
  /**
   * How long it waits in the queue without the queue ahead moving before RESOURCE_BUSY (Infinity
   * for however long); while it moves, up to a cap (slot-wait.ts).
   */
  waitMs: number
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
  /** Its holder record's file, which a started process's keeper beats; none for a covered grant. */
  record: string | undefined
  /** Gives the grant to process `pid`, its record naming that process, held until it exits. */
  reown: (pid: number) => void
  release: () => void
}>

/** A launch in the queue: its pool and that pool's folder, its record, its job and its notices. */
type Entry = Readonly<{
  ws: Workspace
  pool: Pool
  folder: PoolFolder
  size: number
  source: string
  /** What the launch wants of the pool before any cap, and what its parent's grant covers of it. */
  count: number
  covered: number
  me: SlotHolder
  job: Job | undefined
  waitMs: number
  inClaim: boolean
  player: boolean
  say: WaitReporter
}>

/** Where a launch stands after a try: granted, or whether (and how) it has begun to wait. */
type QueueState = Readonly<{
  /** The launch's record: its place in the queue is the time it joined it, set under the lock. */
  me: SlotHolder
  granted: boolean
  waiting: boolean
  /** How many launches queue ahead of it, as it last looked. */
  ahead: number
  doneWaiting?: (() => void) | undefined
  /** When the wait began, by performance.now, and when it gives up. */
  started: number
  clock: WaitClock
  /** Why it took less than it wants, once granted: it wants more than the whole pool. */
  note?: string | undefined
}>

/**
 * The launch as its wait notices name it.
 * @param entry - The launch.
 * @param state - Its place in the queue.
 * @returns The waiter.
 */
const waiter = (entry: Entry, state: QueueState): Waiter => ({
  ws: entry.ws,
  me: state.me,
  wanted: entry.pool.wanted(state.me.slots),
  measure: { size: entry.size, amount: entry.pool.amount },
  waitMs: entry.waitMs,
  clock: state.clock,
  inClaim: entry.inClaim,
})

/**
 * When a launch joins the queue, under the pool's lock: now, or just after the latest waiter when
 * the clock has not moved past it, so the queue's order is the order launches joined it.
 * @param queue - The waiters.
 * @returns The join time.
 */
function joinTime(queue: readonly SlotHolder[]): string {
  const latest = Math.max(
    0,
    ...queue.map((w) => Date.parse(w.since)).filter((time) => Number.isFinite(time)),
  )
  return new Date(Math.max(Date.now(), latest + 1)).toISOString()
}

/**
 * The first refusal: the launch joins the queue, marks its job and says what it waits behind.
 * @param entry - The launch.
 * @param state - Its place in the queue.
 * @param holders - The pool's holders.
 * @param ahead - The waiters ahead of it.
 * @returns Its place, now waiting.
 */
function startWaiting(
  entry: Entry,
  state: QueueState,
  holders: readonly SlotHolder[],
  ahead: readonly SlotHolder[],
): QueueState {
  const me = { ...state.me, since: joinTime(ahead) }
  entry.folder.write('waiting', me)
  const doneWaiting = entry.job?.waitFor(me.slots, entry.pool.kind)
  const joined = { ...state, me, waiting: true, doneWaiting }
  entry.say(waiter(entry, joined), holders, ahead, performance.now())
  return joined
}

/**
 * A later refusal: the launch says again what it waits behind when that is news.
 * @param entry - The launch.
 * @param state - Its place in the queue.
 * @param holders - The pool's holders.
 * @param ahead - The waiters ahead of it.
 * @returns Its place.
 */
function keepWaiting(
  entry: Entry,
  state: QueueState,
  holders: readonly SlotHolder[],
  ahead: readonly SlotHolder[],
): QueueState {
  entry.say(waiter(entry, state), holders, ahead, performance.now())
  return state
}

/**
 * Whether the free part of the pool, less what earlier waiters need, admits the launch now; the
 * player's launch always.
 * @param entry - The launch.
 * @param state - Its place in the queue.
 * @param seen - The holders, the waiters ahead and whether its count was capped.
 * @returns Whether it fits.
 */
function fits(
  entry: Entry,
  state: QueueState,
  seen: Readonly<{ holders: readonly SlotHolder[]; ahead: readonly SlotHolder[]; capped: boolean }>,
): boolean {
  if (entry.player) return true
  const { holders, ahead } = seen
  const free = entry.size - totalHeld(holders, entry.size) - totalHeld(ahead, entry.size)
  return (
    free >= state.me.slots &&
    // At a size of 0 nothing is free, so a capped claim runs alone only with no holder beside it.
    (!seen.capped || entry.size > 0 || holders.length === 0) &&
    (entry.pool.strict !== true || ahead.length === 0) &&
    (holders.length === 0 || entry.pool.single?.() !== true)
  )
}

/**
 * One try under the pool's lock: granted when the launch fits (fits), on the first try at any wait
 * and later only before the deadline, which a move of the queue ahead seen before it puts off
 * (lookAtQueue); a refusal past the deadline fails RESOURCE_BUSY, and the first other refusal puts
 * the launch in the queue and marks its job. The lock itself is waited for no later than the
 * deadline.
 * @param given - The launch.
 * @param state - Its place in the queue.
 * @param signal - What ends the wait.
 * @returns Its place after the try.
 */
async function tryOnce(
  given: Entry,
  state: QueueState,
  signal: AbortSignal | undefined,
): Promise<QueueState> {
  const { folder } = given
  const lock = join(given.pool.directory, 'lock')
  const unlock = await mutex(lock, state.me.operation, signal, state.clock.deadline)
  try {
    const holders = folder.live('holders')
    const queue = folder.live('waiting')
    const others = [...holders, ...queue.filter((w) => w.token !== state.me.token)]
    const claim = claimUnderLock(
      { ...given.pool, ...given, unsized: given.pool.unsized, budget: given.pool.budget },
      state.me,
      state.waiting,
      others,
    )
    const entry = { ...given, size: claim.size, source: claim.source, me: claim.me }
    const ahead = queue.filter(
      (w) => w.token !== claim.me.token && (!state.waiting || queuedBefore(w, claim.me)),
    )
    const now = performance.now()
    const clock = lookAtQueue(state.clock, { holders, ahead }, now, given.waitMs)
    const at = { ...state, me: claim.me, clock, ahead: ahead.length }
    if (!entry.player) refuseEndlessWait(waiter(entry, at), holders)
    if (fits(entry, at, { holders, ahead, capped: claim.capped !== undefined })) {
      if (state.waiting && now >= clock.deadline)
        giveUpIfLate(waiter(entry, at), holders, ahead, { now, ms: now - state.started })
      const since = new Date().toISOString()
      folder.write('holders', { ...claim.me, since })
      return { ...at, me: { ...claim.me, since }, granted: true, note: claim.capped }
    }
    giveUpIfLate(waiter(entry, at), holders, ahead, { now, ms: now - state.started })
    if (!state.waiting) return startWaiting(entry, at, holders, ahead)
    return keepWaiting(entry, at, holders, ahead)
  } finally {
    unlock()
  }
}

/**
 * Tries until the launch is granted, leaving the queue however it ends; its granted record, how
 * long it waited, and its grant's note.
 * @param entry - The launch.
 * @param signal - What ends the wait.
 * @returns The grant's record, the wait and the note.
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
    ahead: 0,
    started,
    clock: startWait(started, entry.waitMs),
  }
  using looks = entry.folder.looks({ slowestMs: pollMs, signal })
  try {
    for (;;) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- a poll: each look follows the last
      state = await tryOnce(entry, state, signal)
      if (state.granted) break
      // Wake at the deadline rather than a poll past it, so a short wait fails on time.
      // oxlint-disable-next-line eslint/no-await-in-loop -- a poll: each look follows the last
      await looks.again(state.clock.deadline - performance.now(), state.ahead * turnMs)
    }
  } finally {
    if (state.waiting) entry.folder.remove('waiting', entry.me.token)
    state.doneWaiting?.()
  }
  const waitedMs = state.waiting ? performance.now() - started : 0
  return { me: state.me, waitedMs, note: state.note }
}

/**
 * The grant of a launch its parent's grant covers whole: no record of its own.
 * @param parent - The parent's grant.
 * @param note - The grant's note, if any.
 * @returns The grant.
 */
const coveredGrant = (parent: SlotHolder, note: string | undefined): PoolGrant => ({
  token: parent.token,
  waitedMs: 0,
  note,
  record: undefined,
  reown: () => {},
  release: () => {},
})

/**
 * Takes `request.count` of `request.pool` (capped at its size, with a note), waiting in its queue
 * while too few are free, unless it runs inside a memory claim (fails RESOURCE_BUSY at once) or
 * registers whatever the pool holds (`never`). A launch inside a parent's grant takes only what
 * that grant does not cover.
 * @param ws - The checkout the launch belongs to.
 * @param request - The pool, the count, and how the launch waits.
 * @returns The grant.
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
    ...(request.lasting === true ? { lasting: true as const } : {}),
  }
  const { inClaim } = request
  const folder = poolFolder(pool)
  const granted = await queueFor(
    {
      ws,
      pool,
      folder,
      size: pool.size,
      source: pool.source,
      count,
      covered,
      me,
      job,
      waitMs: inClaim ? 0 : request.waitMs,
      inClaim,
      player: request.player === true,
      say: waitReporter(request.log),
    },
    request.signal,
  )
  return {
    token: me.token,
    waitedMs: granted.waitedMs,
    note: granted.note,
    record: folder.path('holders', me.token),
    reown: (pid) => {
      folder.write('holders', ownedBy(granted.me, pid))
    },
    release: () => {
      folder.remove('holders', me.token)
    },
  }
}
