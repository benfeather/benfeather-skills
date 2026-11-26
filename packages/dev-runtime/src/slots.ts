// Taking engine slots. Every checkout of one repository (the main one and its worktrees) shares one
// pool outside them, and so do godot-dev and blender-dev, so their tests, scenario copies, renders,
// imports, bakes and Blender scripts together run no more engine processes than the pool holds. Each launch takes a slot a process it
// starts and gives them back when they exit; one that finds too few free waits its turn, first come
// first served, so a scenario's three copies are not starved by single tests. A holder that died is
// reaped by pid and process identity, as a checkout lease is. The editor and `play` stay outside.
// The pool's records and status are slot-pool.ts.

import { join } from 'node:path'

import { jobSignal, jobVariable, runningJob, type Job } from './jobs.ts'
import { takeGrant } from './pool-take.ts'
import { inherited, inMemoryClaim } from './slot-holder.ts'
import type { Pool } from './slot-pool.ts'
import { sayTo, slotWaitMs } from './slot-wait.ts'
import type { Workspace } from './workspace.ts'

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
export function stopSignal(
  options: Pick<SlotOptions, 'signal'>,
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
export function waitLog(
  job: Job | undefined,
  jobDirectory: string | undefined,
): string | undefined {
  if (job !== undefined) return job.log('slot-wait')
  return jobDirectory === undefined || jobDirectory === ''
    ? undefined
    : join(jobDirectory, 'logs', 'slot-wait.log')
}

/**
 * Says a grant's note where the launch's wait notices go: stderr, and its job's slot-wait log when
 * its processes (`env`) run inside a job.
 */
export function sayNote(env: SlotOptions['env'], note: string): void {
  const jobDirectory = env?.[jobVariable]
  sayTo(waitLog(runningJob(jobDirectory), jobDirectory), note)
}

/**
 * Takes `count` slots of `options.pool` for the processes a launch starts, waiting in the queue
 * while too few are free; capped at the pool's size, with a note, so a large run cannot wait
 * forever. A launch inside another's processes (GODOT_DEV_SLOTS_HELD) takes only what its parent's
 * grant does not cover. Its job, found from GODOT_DEV_JOB_DIR, is marked waiting while it waits for
 * engine slots, and cancelling the job ends the wait. When every holder waits on a nested launch
 * that can't fit, the latest such launch fails SLOTS_DEADLOCK rather than wait forever. It says who
 * holds the slots as it waits, and fails RESOURCE_BUSY naming them once `options.waitMs` passes, or
 * at once inside an engine's memory claim (GODOT_DEV_MEMORY_HELD), which may not queue.
 */
export async function takeSlots(
  ws: Workspace,
  count: number,
  options: SlotOptions,
): Promise<SlotGrant> {
  const { pool } = options
  const jobDirectory = options.env?.[jobVariable]
  const job = runningJob(jobDirectory)
  const parent = inherited(pool, options.env)
  const grant = await takeGrant(ws, {
    pool,
    count,
    operation: job?.record.operation ?? options.operation ?? 'engine',
    parent,
    inClaim: inMemoryClaim(options.env),
    waitMs: slotWaitMs(options.waitMs, options.env, job),
    never: false,
    job,
    log: () => waitLog(job, jobDirectory),
    signal: stopSignal(options, jobDirectory),
  })
  return {
    release: grant.release,
    env: { [pool.variable]: grant.token },
    waitedMs: grant.waitedMs,
    ...(grant.note === undefined ? {} : { note: grant.note }),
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
