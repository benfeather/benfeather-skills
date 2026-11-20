// Taking engine slots. Every checkout of one repository (the main one and its worktrees) shares one
// pool outside them, and so do godot-dev and blender-dev, so their tests, scenario copies, renders,
// imports, bakes and Blender scripts together run no more engine processes than the pool holds. Each launch takes a slot a process it
// starts and gives them back when they exit; one that finds too few free waits its turn, first come
// first served, so a scenario's three copies are not starved by single tests. A holder that died is
// reaped by pid and process identity, as a checkout lease is. The editor and `play` stay outside.
// The pool's records and status are slot-pool.ts.

import { rmSync } from 'node:fs'
import { join } from 'node:path'

import { holdRecord } from './held-record.ts'
import { jobSignal, jobVariable, runningJob, type Job } from './jobs.ts'
import { mutex } from './lock-dir.ts'
import { checkDeadlock } from './slot-deadlock.ts'
import { holderRecord, inherited } from './slot-holder.ts'
import { before, reap, sum, type Pool, type SlotHolder } from './slot-pool.ts'
import {
  giveUpIfLate,
  slotWaitMs,
  waitReporter,
  type WaitReporter,
  type Waiter,
} from './slot-wait.ts'
import type { Workspace } from './workspace.ts'

const pollMs = 250

/** A grant: its release, the environment its processes inherit it through, and any note. */
export interface SlotGrant {
  readonly release: () => void
  readonly env: Readonly<Record<string, string>>
  /** Milliseconds spent queued for the slots; 0 when they were free. */
  readonly waitedMs: number
  /** Why fewer slots were taken than processes started, when the pool is smaller. */
  readonly note?: string
}

/** What a launch takes slots of, the environment it runs in, and what cancels its wait. */
export interface SlotOptions {
  readonly env?: Readonly<Record<string, string | undefined>> | undefined
  readonly signal?: AbortSignal | undefined
  readonly operation?: string
  /**
   * How long to wait for the slots before failing RESOURCE_BUSY (Infinity for however long); by
   * default GODOT_DEV_SLOT_WAIT's seconds, else however long inside a job and 90 s outside one.
   */
  readonly waitMs?: number | undefined
  /** The repository's engine slots (repositoryPool), or the machine's GPU lease (gpuPool). */
  readonly pool: Pool
}

/** The job's cancellation, beside the caller's: `job cancel` ends a wait in the queue. */
function stopSignal(
  options: SlotOptions,
  jobDirectory: string | undefined,
): AbortSignal | undefined {
  const cancelled = jobSignal(jobDirectory)
  return options.signal !== undefined && cancelled !== undefined
    ? AbortSignal.any([options.signal, cancelled])
    : (options.signal ?? cancelled)
}

/**
 * The log a job's launches write their wait notices to: the running job's slot-wait log, or the
 * same file in the job's folder from a launch in another of its processes.
 */
function waitLog(job: Job | undefined, jobDirectory: string | undefined): string | undefined {
  if (job !== undefined) return job.log('slot-wait')
  return jobDirectory === undefined || jobDirectory === ''
    ? undefined
    : join(jobDirectory, 'logs', 'slot-wait.log')
}

/** A launch in the queue: its pool, its record, its job and its notices. */
interface Entry {
  readonly ws: Workspace
  readonly directory: string
  readonly size: number
  readonly me: SlotHolder
  /** The job marked waiting while the launch waits, and for what. */
  readonly job: Job | undefined
  readonly kind: Pool['kind']
  readonly wanted: Pool['wanted']
  readonly source: string
  readonly waitMs: number
  readonly say: WaitReporter
}

/** Where a launch stands after a try: granted, or whether (and how) it has begun to wait. */
interface QueueState {
  readonly granted: boolean
  readonly waiting: boolean
  readonly doneWaiting?: (() => void) | undefined
  /** When the wait began, and when it gives up (Infinity for never), by performance.now. */
  readonly started: number
  readonly deadline: number
  /** Polls in a row that found this launch the one to fail for a deadlock. */
  readonly stalls: number
}

/** The launch as its wait notices name it. */
const waiter = (entry: Entry, deadline: number): Waiter => ({
  ws: entry.ws,
  me: entry.me,
  wanted: entry.wanted(entry.me.slots),
  deadline,
})

/** The first refusal: the launch joins the queue, marks its job and says what it waits behind. */
function startWaiting(
  entry: Entry,
  state: QueueState,
  holders: readonly SlotHolder[],
  ahead: readonly SlotHolder[],
): QueueState {
  const { directory, me } = entry
  holdRecord(join(directory, 'waiting', `${me.token}.json`), me)
  const doneWaiting = entry.job?.waitFor(me.slots, entry.kind === 'gpu')
  entry.say(waiter(entry, state.deadline), holders, ahead, performance.now())
  return { ...state, waiting: true, doneWaiting, stalls: 0 }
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
  const stalls = checkDeadlock(entry, holders, lists.queue, state.stalls)
  entry.say(waiter(entry, state.deadline), holders, lists.ahead, performance.now())
  return { ...state, stalls }
}

/**
 * One try under the pool's lock: the slots are granted when the free ones, less those every earlier
 * waiter needs, cover them, on the first try at any wait and later only before the deadline; a
 * refusal past the deadline fails RESOURCE_BUSY, and the first other refusal puts the launch in the
 * queue and marks its job. The lock itself is waited for no later than the deadline.
 */
async function admit(
  entry: Entry,
  state: QueueState,
  signal: AbortSignal | undefined,
): Promise<QueueState> {
  const { directory, me } = entry
  const unlock = await mutex(join(directory, 'lock'), me.operation, signal, state.deadline)
  try {
    const holders = reap(join(directory, 'holders'))
    const queue = reap(join(directory, 'waiting'))
    const ahead = queue.filter((w) => w.token !== me.token && (!state.waiting || before(w, me)))
    const now = performance.now()
    const fits = entry.size - sum(holders) - sum(ahead) >= me.slots
    if (fits && (!state.waiting || now < state.deadline)) {
      holdRecord(join(directory, 'holders', `${me.token}.json`), {
        ...me,
        since: new Date().toISOString(),
      })
      return { ...state, granted: true }
    }
    giveUpIfLate(waiter(entry, state.deadline), holders, ahead, { now, ms: now - state.started })
    if (!state.waiting) return startWaiting(entry, state, holders, ahead)
    return keepWaiting(entry, state, holders, { queue, ahead })
  } finally {
    unlock()
  }
}

/** Tries until the launch is granted, leaving the queue however it ends; how long it waited. */
async function queueFor(entry: Entry, signal: AbortSignal | undefined): Promise<number> {
  const started = performance.now()
  let state: QueueState = {
    granted: false,
    waiting: false,
    stalls: 0,
    started,
    deadline: started + entry.waitMs,
  }
  try {
    for (;;) {
      state = await admit(entry, state, signal)
      if (state.granted) break
      // Wake at the deadline rather than a poll past it, so a short wait fails on time.
      await Bun.sleep(Math.max(1, Math.min(pollMs, state.deadline - performance.now())))
    }
  } finally {
    if (state.waiting)
      rmSync(join(entry.directory, 'waiting', `${entry.me.token}.json`), { force: true })
    state.doneWaiting?.()
  }
  return state.waiting ? performance.now() - started : 0
}

/**
 * Takes `count` slots of `options.pool` for the processes a launch starts, waiting in the queue
 * while too few are free; capped at the pool's size, with a note, so a large run cannot wait
 * forever. A launch inside another's processes (GODOT_DEV_SLOTS_HELD) takes only what its parent's
 * grant does not cover. Its job, found from GODOT_DEV_JOB_DIR, is marked waiting while it waits for
 * engine slots, and cancelling the job ends the wait. When every holder waits on a nested launch
 * that can't fit, the latest such launch fails SLOTS_DEADLOCK rather than wait forever. It says who
 * holds the slots as it waits, and fails RESOURCE_BUSY naming them once `options.waitMs` passes.
 */
export async function takeSlots(
  ws: Workspace,
  count: number,
  options: SlotOptions,
): Promise<SlotGrant> {
  const { pool } = options
  const { directory, size } = pool
  const jobDirectory = options.env?.[jobVariable]
  const job = runningJob(jobDirectory)
  const operation = job?.record.operation ?? options.operation ?? 'engine'
  const need = Math.min(count, size)
  const capped =
    count > size
      ? {
          note: `${operation} starts ${count} engine processes, more than the pool's ${size} slots: it took all ${size}.`,
        }
      : {}
  const parent = inherited(pool, options.env)
  const extra = need - (parent?.covers ?? 0)
  if (parent && extra <= 0)
    return { release: () => {}, env: { [pool.variable]: parent.token }, waitedMs: 0, ...capped }
  const me = holderRecord(ws, operation, { extra, need, job, parent })
  const waitedMs = await queueFor(
    {
      ws,
      directory,
      size,
      me,
      job,
      kind: pool.kind,
      wanted: pool.wanted,
      source: pool.source,
      waitMs: slotWaitMs(options.waitMs, options.env, job),
      say: waitReporter(() => waitLog(job, jobDirectory)),
    },
    stopSignal(options, jobDirectory),
  )
  return {
    release: () => {
      rmSync(join(directory, 'holders', `${me.token}.json`), { force: true })
    },
    env: { [pool.variable]: me.token },
    waitedMs,
    ...capped,
  }
}

/**
 * Whether a launch whose processes see `env` (else this process's environment) inherits a live
 * grant of `pool` from a parent launch, as a run inside render run --mode gpu inherits its GPU
 * lease.
 */
export function inheritsGrant(
  pool: Pool,
  env?: Readonly<Record<string, string | undefined>>,
): boolean {
  return inherited(pool, env) !== undefined
}

/** Runs `action` holding `count` slots, given the environment its processes inherit them through. */
export async function withSlots<T>(
  ws: Workspace,
  count: number,
  options: SlotOptions,
  action: (env: Readonly<Record<string, string | undefined>>, grant: SlotGrant) => Promise<T>,
): Promise<T> {
  const grant = await takeSlots(ws, count, options)
  try {
    return await action({ ...options.env, ...grant.env }, grant)
  } finally {
    grant.release()
  }
}
