// The records of a pool's holders and waiters on disk: what each holds, reading one back and
// checking it, and reaping those of processes that are gone; and the checkout a repository pool
// belongs to, which pruning (pool-prune.ts) reads. The pools themselves are slot-pool.ts.

import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'

import { z } from 'zod'

import { errorCode } from './error-code.ts'
import { forgetVanishedWatches } from './forget-vanished-watches.ts'
import { holdRecord } from './hold-record.ts'
import { holderGone } from './holder-gone.ts'
import { reapRecord } from './reap-record.ts'

/** One grant of slots: who took them, and how many. */
export interface SlotHolder {
  readonly token: string
  readonly pid: number
  readonly identity: string
  /** The pid namespace `pid` was recorded in; absent in records written before it. */
  readonly namespace?: string
  /** Slots taken from the pool. */
  readonly slots: number
  /** These and the slots of the holder that started this one, which its processes may use. */
  readonly covers: number
  readonly operation: string
  readonly checkout: string
  readonly job: string | null
  /** When it was granted, or for a waiter when it began to wait: the queue's order. */
  readonly since: string
  /** The token of the grant it was launched inside (GODOT_DEV_SLOTS_HELD), if any. */
  readonly parent?: string
  /**
   * The size it judges the pool by, and where that came from, for a pool every launch must judge by
   * one size (Pool.oneSize).
   */
  readonly budget?: Readonly<{ size: number; source: string; off?: true }>
  /** The cap of the run it admits, for a pool whose launches claim less than that (memory). */
  readonly limit?: number
  /**
   * The size it judged the pool by, for a pool each launch sizes for itself (the GPU lease, Pool.
   * unsized): a record that took all of it holds the whole pool, whatever size another judges by.
   */
  readonly of?: number
}

/**
 * A holder or waiter as the pool's status shows it: stale when its process is gone (holderGone, by
 * the record's own heartbeat).
 */
export type PoolRecord = SlotHolder & { readonly stale?: true }

/**
 * What a holder or waiter record must have whole to be read: its process identity, or no liveness
 * check can be made. The rest is read leniently (recordOf), so a live holder with a malformed
 * amount still counts.
 */
const identitySchema = z.looseObject({
  token: z.unknown().optional(),
  pid: z.number().int().positive(),
  identity: z.string(),
})
const budgetSchema = z.object({
  size: z.number().nonnegative(),
  source: z.string(),
  off: z.literal(true).optional(),
})

/** An amount of the pool as a record holds it: NaN when malformed, which holds counts as the whole. */
const amountOf = (value: unknown): number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : Number.NaN
const textOf = (value: unknown, otherwise: string): string =>
  typeof value === 'string' ? value : otherwise

/**
 * A record read back from `raw`, or undefined when it has no whole process identity; its token is
 * its file's name (`named`) when it carries none, so a live holder still counts.
 */
function recordOf(raw: unknown, named: string): SlotHolder | undefined {
  const parsed = identitySchema.safeParse(raw)
  if (!parsed.success) return undefined
  const { token, pid, identity, ...rest } = parsed.data
  const budget = budgetSchema.safeParse(rest['budget'])
  return {
    token: typeof token === 'string' ? token : named,
    pid,
    identity,
    ...(typeof rest['namespace'] === 'string' ? { namespace: rest['namespace'] } : {}),
    slots: amountOf(rest['slots']),
    covers: amountOf(rest['covers']),
    operation: textOf(rest['operation'], 'an unknown launch'),
    checkout: textOf(rest['checkout'], ''),
    job: typeof rest['job'] === 'string' ? rest['job'] : null,
    since: textOf(rest['since'], ''),
    ...(typeof rest['parent'] === 'string' ? { parent: rest['parent'] } : {}),
    ...(Number.isFinite(amountOf(rest['limit'])) ? { limit: amountOf(rest['limit']) } : {}),
    ...(Number.isFinite(amountOf(rest['of'])) ? { of: amountOf(rest['of']) } : {}),
    ...(budget.success
      ? {
          budget: {
            size: budget.data.size,
            source: budget.data.source,
            ...(budget.data.off === true ? { off: true as const } : {}),
          },
        }
      : {}),
  }
}

/** Reads one holder or waiter record; undefined mid-write, once removed, or without an identity. */
export function readRecord(path: string): SlotHolder | undefined {
  let raw: unknown
  try {
    raw = JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    // Mid-write, or removed as it was read.
    return undefined
  }
  return recordOf(raw, basename(path, '.json'))
}

/** `record` with the size it judged its pool by: its own, else `unsized` (Pool.unsized). */
const judged = <T extends SlotHolder>(record: T, unsized: number | undefined): T =>
  unsized === undefined || record.of !== undefined ? record : { ...record, of: unsized }

/**
 * The records in one of the pool's folders, each marked stale when its process is gone; one without
 * the size it judged the pool by judged it by `unsized`, when given (Pool.unsized).
 */
export function records(directory: string, unsized?: number): PoolRecord[] {
  if (!existsSync(directory)) return []
  return readdirSync(directory)
    .filter((name) => name.endsWith('.json'))
    .flatMap((name) => {
      const path = join(directory, name)
      const record = readRecord(path)
      if (record === undefined) return []
      const read = judged(record, unsized)
      return [holderGone(path, record) ? { ...read, stale: true as const } : read]
    })
}

function isOld(path: string): boolean {
  try {
    return Date.now() - statSync(path).mtimeMs > 5000
  } catch {
    return false
  }
}

/**
 * The live records of a folder, removing those of dead processes and unreadable leftovers, and
 * forgetting the watches of records gone from it; `unsized` as records takes it.
 */
export function reap(directory: string, unsized?: number): SlotHolder[] {
  mkdirSync(directory, { recursive: true })
  const live: SlotHolder[] = []
  const names = readdirSync(directory)
  forgetVanishedWatches(directory, names)
  for (const name of names) {
    const path = join(directory, name)
    const record = readRecord(path)
    if (record !== undefined && !holderGone(path, record)) live.push(judged(record, unsized))
    else if (record !== undefined || isOld(path)) reapRecord(path)
  }
  return live
}

/**
 * What a record holds of a pool of `size`: its slots; or the whole pool when they are not a number
 * of at least 0, so a live holder whose record is malformed blocks admission until its process
 * ends; or when they are all of the size it judged the pool by (`of`), so a run that took the whole
 * of a smaller pool (a timed run's GPU lease on an older build) still has it to itself.
 */
export function holds(record: SlotHolder, size: number): number {
  if (!Number.isFinite(record.slots) || record.slots < 0) return size
  if (record.of !== undefined && record.slots > 0 && record.slots >= record.of)
    return Math.max(size, record.slots)
  return record.slots
}
/** How many slots the records hold together, of a pool of `size`. */
export const sum = (list: readonly SlotHolder[], size: number): number =>
  list.reduce((total, r) => total + holds(r, size), 0)
/** Whether `a` came before `b` in the queue: the earlier, then the lower token. */
export const before = (a: SlotHolder, b: SlotHolder): boolean =>
  a.since < b.since || (a.since === b.since && a.token < b.token)

/** Writes a holder or waiter record where its pool's readers find it. */
export function writeRecord(path: string, record: SlotHolder): void {
  holdRecord(path, record)
}

/** The file a repository pool records its main checkout in, written under the pool's lock. */
const rootFile = 'root'

/**
 * Records `root`, the main checkout a pool belongs to, so pruning can tell when it is gone; called
 * under the pool's lock, where pruning reads it, so it is never read half written. It is only for
 * pruning, so it never fails the launch: a pool it can't be written to (a full disk) records none,
 * and pruning keeps it.
 */
export function recordRoot(directory: string, root: string): void {
  try {
    if (recordedRoot(directory) !== root) writeFileSync(join(directory, rootFile), root)
  } catch {
    // Pruning keeps a pool that records no checkout, or one it can't read.
  }
}

/** The main checkout a pool records, or undefined for one that records none. */
export function recordedRoot(directory: string): string | undefined {
  try {
    const root = readFileSync(join(directory, rootFile), 'utf8')
    return root === '' ? undefined : root
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return undefined
    throw error
  }
}
