// Taking engine slots. Every checkout of one repository (the main one and its worktrees) shares one
// pool outside them, and so do godot-dev and blender-dev, so their tests, scenario copies, renders,
// imports, bakes and Blender scripts together run no more engine processes than the pool holds. Each launch takes a slot a process it
// starts and gives them back when they exit; one that finds too few free waits its turn, first come
// first served, so a scenario's three copies are not starved by single tests. A holder that died is
// reaped by pid and process identity, as a checkout lease is. The editor and `play` stay outside.
// The pool's records and status are slot-pool.ts.

import { randomUUID } from 'node:crypto'
import { rmSync } from 'node:fs'
import { join } from 'node:path'

import { jobSignal, jobVariable, runningJob, type Job } from './jobs.ts'
import { atomicJson } from './json-file.ts'
import { mutex } from './lock-dir.ts'
import { alive, processIdentity } from './process-identity.ts'
import {
  before,
  describeHolders,
  readRecord,
  reap,
  sum,
  type Pool,
  type SlotHolder,
} from './slot-pool.ts'
import { ToolError } from './tool-error.ts'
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
  /** The repository's engine slots (repositoryPool), or the GPU lease, whose waits mark no job. */
  readonly pool: Pool
}

function inherited(pool: Pool, env: SlotOptions['env']): SlotHolder | undefined {
  const token = env?.[pool.variable] ?? process.env[pool.variable]
  if (token === undefined || !/^[\w-]+$/u.test(token)) return undefined
  const holder = readRecord(join(pool.directory, 'holders', `${token}.json`))
  return holder !== undefined && alive(holder.pid, holder.identity) ? holder : undefined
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

/** A launch in the queue: its pool, its record and its job. */
interface Entry {
  readonly ws: Workspace
  readonly directory: string
  readonly size: number
  readonly me: SlotHolder
  readonly job: Job | undefined
  readonly wanted: Pool['wanted']
  readonly source: string
}

/** Where a launch stands after a try: granted, or whether (and how) it has begun to wait. */
interface QueueState {
  readonly granted: boolean
  readonly waiting: boolean
  readonly doneWaiting?: (() => void) | undefined
  /** Polls in a row that found this launch the one to fail for a deadlock. */
  readonly stalls: number
}

/**
 * The waiter to fail when the pool can never move: every holder waits, through its processes, on a
 * launch in the queue (as two `render run -- scenario run` chains on a small pool do), and the
 * first in the queue doesn't fit. Failing the latest nested waiter lets its chain end and give its
 * slots back.
 */
function deadlockVictim(
  size: number,
  holders: readonly SlotHolder[],
  queue: readonly SlotHolder[],
): SlotHolder | undefined {
  const ordered = queue.toSorted((a, b) => (before(a, b) ? -1 : 1))
  const first = ordered[0]
  if (first === undefined || size - sum(holders) >= first.slots) return undefined
  const parents = new Map(holders.map((h) => [h.token, h.parent]))
  const blocked = new Set<string>()
  for (const waiter of ordered) {
    for (
      let token = waiter.parent;
      token !== undefined && token !== '' && !blocked.has(token);
      token = parents.get(token)
    )
      blocked.add(token)
  }
  if (!holders.every((h) => blocked.has(h.token))) return undefined
  return ordered.findLast((w) => w.parent !== undefined)
}

/**
 * The stalls after this poll: 0 unless this launch is the deadlock's victim; it fails when it is on
 * two polls in a row.
 */
function checkDeadlock(
  entry: Entry,
  holders: readonly SlotHolder[],
  queue: readonly SlotHolder[],
  stalls: number,
): number {
  const { ws, size, me } = entry
  if (deadlockVictim(size, holders, queue)?.token !== me.token) return 0
  if (stalls + 1 < 2) return stalls + 1
  const held = sum(holders)
  throw new ToolError(
    'SLOTS_DEADLOCK',
    `Engine slot deadlock: ${me.operation} wants ${me.slots} more of the pool's ${size} slots, but ${describeHolders(ws, holders)} hold ${held}, and each waits on a launch queued inside it, so none will be given back. This launch fails so the others can go on. Run nested launches such as render run -- scenario run one at a time, or raise the pool (GODOT_DEV_SLOTS, or ${entry.source}).`,
    { size, held, wants: me.slots, queued: queue.length },
  )
}

/** The first refusal: the launch joins the queue, marks its job and says what it waits behind. */
function startWaiting(
  entry: Entry,
  holders: readonly SlotHolder[],
  ahead: readonly SlotHolder[],
): QueueState {
  const { directory, me } = entry
  atomicJson(join(directory, 'waiting', `${me.token}.json`), me)
  const doneWaiting = entry.job?.waitForSlots(me.slots)
  const queued =
    ahead.length > 0 ? `, and ${ahead.length} launches queued before it want ${sum(ahead)}` : ''
  const now = Date.now()
  if (now - (lastSaid.get(me.operation) ?? -Infinity) >= sayEveryMs) {
    lastSaid.set(me.operation, now)
    console.error(
      `${me.operation}: waiting for ${entry.wanted(me.slots)}, which ${describeHolders(entry.ws, holders)} hold${queued}.`,
    )
  }
  return { granted: false, waiting: true, doneWaiting, stalls: 0 }
}

/**
 * When this process last said each operation waits: a gate's many launches each queue, and saying
 * so for every one buried its result under a hundred lines, so it says so once a minute.
 */
const lastSaid = new Map<string, number>()
const sayEveryMs = 60_000

/**
 * One try under the pool's lock: the slots are granted when the free ones, less those every earlier
 * waiter needs, cover them; the first refusal puts the launch in the queue and marks its job.
 */
async function admit(
  entry: Entry,
  state: QueueState,
  signal: AbortSignal | undefined,
): Promise<QueueState> {
  const { directory, me } = entry
  const unlock = await mutex(join(directory, 'lock'), me.operation, signal)
  try {
    const holders = reap(join(directory, 'holders'))
    const queue = reap(join(directory, 'waiting'))
    const ahead = queue.filter((w) => w.token !== me.token && (!state.waiting || before(w, me)))
    if (entry.size - sum(holders) - sum(ahead) >= me.slots) {
      atomicJson(join(directory, 'holders', `${me.token}.json`), {
        ...me,
        since: new Date().toISOString(),
      })
      return { ...state, granted: true }
    }
    if (!state.waiting) return startWaiting(entry, holders, ahead)
    return { ...state, stalls: checkDeadlock(entry, holders, queue, state.stalls) }
  } finally {
    unlock()
  }
}

/** Tries until the launch is granted, leaving the queue however it ends; how long it waited. */
async function queueFor(entry: Entry, signal: AbortSignal | undefined): Promise<number> {
  const started = Date.now()
  let state: QueueState = { granted: false, waiting: false, stalls: 0 }
  try {
    for (;;) {
      state = await admit(entry, state, signal)
      if (state.granted) break
      await Bun.sleep(pollMs)
    }
  } finally {
    if (state.waiting)
      rmSync(join(entry.directory, 'waiting', `${entry.me.token}.json`), { force: true })
    state.doneWaiting?.()
  }
  return state.waiting ? Date.now() - started : 0
}

/** A launch's grant record, before it is granted. */
function holderRecord(
  ws: Workspace,
  operation: string,
  slots: Readonly<{
    extra: number
    need: number
    job: Job | undefined
    parent: SlotHolder | undefined
  }>,
): SlotHolder {
  const { job, parent } = slots
  return {
    token: randomUUID(),
    pid: process.pid,
    identity: processIdentity(process.pid),
    slots: slots.extra,
    covers: slots.need,
    operation,
    checkout: ws.root,
    job: job?.record.id ?? null,
    since: new Date().toISOString(),
    ...(parent ? { parent: parent.token } : {}),
  }
}

/**
 * Takes `count` slots of `options.pool` for the processes a launch starts, waiting in the queue
 * while too few are free; capped at the pool's size, with a note, so a large run cannot wait
 * forever. A launch inside another's processes (GODOT_DEV_SLOTS_HELD) takes only what its parent's
 * grant does not cover. Its job, found from GODOT_DEV_JOB_DIR, is marked waiting while it waits for
 * engine slots, and cancelling the job ends the wait. When every holder waits on a nested launch
 * that can't fit, the latest such launch fails SLOTS_DEADLOCK rather than wait forever.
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
      job: pool.marksJob ? job : undefined,
      wanted: pool.wanted,
      source: pool.source,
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
