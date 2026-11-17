// The machine-wide Godot slot pool as it stands: where it lives, its size, the records of who holds
// slots and who waits, and those records described for messages and `doctor`. Taking and giving
// back slots is src/core/slots.ts.

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { availableParallelism, homedir } from 'node:os'
import { basename, join, relative } from 'node:path'

import { config } from './config.ts'
import type { Workspace } from './context.ts'
import { alive } from './locks.ts'

/** One grant of slots: who took them, and how many. */
export interface SlotHolder {
  readonly token: string
  readonly pid: number
  readonly identity: string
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
}

/** A holder or waiter as the pool's status shows it: stale when its process is gone. */
export type PoolRecord = SlotHolder & { readonly stale?: true }

/** An environment variable's value, when it is set to something. */
function setting(name: string): string | undefined {
  const value = process.env[name]
  return value === undefined || value === '' ? undefined : value
}

/** Where the machine's pools live: GODOT_DEV_SLOTS_DIR, else the user's cache. */
export function poolsRoot(): string {
  return (
    setting('GODOT_DEV_SLOTS_DIR') ??
    join(setting('XDG_CACHE_HOME') ?? join(homedir(), '.cache'), 'godot-dev', 'slots')
  )
}

/** The pool every checkout of this repository shares, keyed by the main checkout's path. */
export function poolDirectory(ws: Workspace): string {
  const base = poolsRoot()
  const key = createHash('sha256').update(ws.mainRoot).digest('hex').slice(0, 12)
  return join(base, `${basename(ws.mainRoot)}-${key}`)
}

/** The pool's size and where it came from: GODOT_DEV_SLOTS, engine.slots, or half the cores. */
export function poolSize(ws: Workspace): { size: number; source: string } {
  const forced = Number(process.env['GODOT_DEV_SLOTS'])
  if (Number.isInteger(forced) && forced >= 1) return { size: forced, source: 'GODOT_DEV_SLOTS' }
  const configured = config(ws).engine.slots
  if (configured !== undefined) return { size: configured, source: 'engine.slots' }
  const cores = availableParallelism()
  return { size: Math.max(2, Math.floor(cores / 2)), source: `half of ${cores} cores` }
}

/** A launch's processes inherit its grant through this variable: a nested godot-dev takes none. */
export const heldVariable = 'GODOT_DEV_SLOTS_HELD'

/**
 * A pool to take slots of: where its records live, its size, the variable a launch's processes
 * inherit a grant through, and what a waiter waits for, for its message (`3 of the 8 Godot
 * slots`).
 */
export interface Pool {
  readonly directory: string
  readonly size: number
  readonly variable: string
  readonly wanted: (slots: number) => string
}

/** The repository's Godot slot pool. */
export function godotPool(ws: Workspace): Pool {
  const { size } = poolSize(ws)
  return {
    directory: poolDirectory(ws),
    size,
    variable: heldVariable,
    wanted: (slots) => `${slots} of the ${size} Godot slots`,
  }
}

export function readRecord(path: string): SlotHolder | undefined {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as SlotHolder
  } catch {
    // Mid-write, or removed as it was read.
    return undefined
  }
}

/** The records in one of the pool's folders, each marked stale when its process is gone. */
function records(directory: string): PoolRecord[] {
  if (!existsSync(directory)) return []
  return readdirSync(directory)
    .filter((name) => name.endsWith('.json'))
    .flatMap((name) => {
      const record = readRecord(join(directory, name))
      if (record === undefined) return []
      return [alive(record.pid, record.identity) ? record : { ...record, stale: true as const }]
    })
}

function isOld(path: string): boolean {
  try {
    return Date.now() - statSync(path).mtimeMs > 5000
  } catch {
    return false
  }
}

/** The live records of a folder, removing those of dead processes and unreadable leftovers. */
export function reap(directory: string): SlotHolder[] {
  mkdirSync(directory, { recursive: true })
  const live: SlotHolder[] = []
  for (const name of readdirSync(directory)) {
    const path = join(directory, name)
    const record = readRecord(path)
    if (record !== undefined && alive(record.pid, record.identity)) live.push(record)
    else if (record !== undefined || isOld(path)) rmSync(path, { force: true })
  }
  return live
}

export const sum = (list: readonly SlotHolder[]): number =>
  list.reduce((total, r) => total + r.slots, 0)
export const before = (a: SlotHolder, b: SlotHolder): boolean =>
  a.since < b.since || (a.since === b.since && a.token < b.token)

export interface PoolStatus {
  directory: string
  size: number
  source: string
  held: number
  free: number
  holders: PoolRecord[]
  waiting: PoolRecord[]
}

/** The pool as it stands; read-only, so a dead holder is shown stale, not removed. */
export function poolStatus(ws: Workspace): PoolStatus {
  const directory = poolDirectory(ws)
  const { size, source } = poolSize(ws)
  const holders = records(join(directory, 'holders'))
  const held = sum(holders.filter((h) => h.stale !== true))
  return {
    directory,
    size,
    source,
    held,
    free: Math.max(0, size - held),
    holders,
    waiting: records(join(directory, 'waiting')).toSorted((a, b) => (before(a, b) ? -1 : 1)),
  }
}

/** Who holds the pool, one entry a job: `verify (job ID) in the main checkout: 4`. */
export function describeHolders(ws: Workspace, holders: readonly SlotHolder[]): string {
  const groups = new Map<string, number>()
  for (const holder of holders) {
    const place = relative(ws.mainRoot, holder.checkout) || 'the main checkout'
    const job = holder.job !== null && holder.job !== '' ? ` (job ${holder.job})` : ''
    const label = `${holder.operation}${job} in ${place}`
    groups.set(label, (groups.get(label) ?? 0) + holder.slots)
  }
  return groups.size > 0
    ? [...groups].map(([label, slots]) => `${label}: ${slots}`).join('; ')
    : 'nothing'
}

/** Why a job waits, for a message: `waiting since T for 3 Godot slots, which X hold (pool of 8)`. */
export function describeWait(
  ws: Workspace,
  waiting: Readonly<{ slots: number; since: string }>,
): string {
  const pool = poolStatus(ws)
  return `waiting since ${waiting.since} for ${waiting.slots} Godot slot${waiting.slots === 1 ? '' : 's'}, which ${describeHolders(
    ws,
    pool.holders.filter((h) => h.stale !== true),
  )} hold (${pool.held} of ${pool.size} held, ${pool.waiting.length} launches queued)`
}

/** The pool for `doctor`: its size, who holds it and who waits, by checkout, command and job. */
export function poolReport(ws: Workspace): unknown {
  const pool = poolStatus(ws)
  const entry = (r: PoolRecord) => ({
    checkout: relative(ws.mainRoot, r.checkout) || '.',
    operation: r.operation,
    job: r.job,
    slots: r.slots,
    pid: r.pid,
    since: r.since,
    ...(r.stale === true ? { stale: true } : {}),
  })
  return {
    directory: pool.directory,
    size: pool.size,
    source: pool.source,
    held: pool.held,
    free: pool.free,
    summary: `${pool.held} of ${pool.size} slots held by ${describeHolders(
      ws,
      pool.holders.filter((h) => h.stale !== true),
    )}; ${pool.waiting.filter((w) => w.stale !== true).length} launches waiting`,
    holders: pool.holders.map((r) => entry(r)),
    waiting: pool.waiting.map((r) => entry(r)),
  }
}
