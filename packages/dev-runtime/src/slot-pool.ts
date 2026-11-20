// The machine's engine slot pools as they stand: where they live, their size, the records of who
// holds slots and who waits, and those records described for messages and `doctor`. Godot and
// Blender runs take slots of the same pool: a repository's, shared by its checkouts and by every
// tool. Taking and giving back slots is slots.ts.

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { availableParallelism, homedir } from 'node:os'
import { basename, join, relative } from 'node:path'

import { forgetVanishedWatches } from './forget-vanished-watches.ts'
import { holderGone } from './holder-gone.ts'
import { reapRecord } from './reap-record.ts'
import type { Workspace } from './workspace.ts'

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
}

/**
 * A holder or waiter as the pool's status shows it: stale when its process is gone (holderGone, by
 * the record's own heartbeat).
 */
export type PoolRecord = SlotHolder & { readonly stale?: true }

/** An environment variable's value, when it is set to something. */
function setting(name: string): string | undefined {
  const value = process.env[name]
  return value === undefined || value === '' ? undefined : value
}

/**
 * Where the machine's pools live: GODOT_DEV_SLOTS_DIR, else the user's cache. The folder keeps the
 * name it had when godot-dev alone used it, so a godot-dev built before blender-dev shares it.
 */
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

/** A tool's own setting of the pool's size, and its name for messages (`engine.slots`). */
export interface SizeSetting {
  readonly slots: number | undefined
  readonly source: string
}

/** The pool's size and where it came from: GODOT_DEV_SLOTS, the tool's setting, or half the cores. */
export function poolSize(configured?: Readonly<SizeSetting>): { size: number; source: string } {
  const forced = Number(process.env['GODOT_DEV_SLOTS'])
  if (Number.isInteger(forced) && forced >= 1) return { size: forced, source: 'GODOT_DEV_SLOTS' }
  if (configured?.slots !== undefined) return { size: configured.slots, source: configured.source }
  const cores = availableParallelism()
  return { size: Math.max(2, Math.floor(cores / 2)), source: `half of ${cores} cores` }
}

/** A launch's processes inherit its grant through this variable: a nested launch takes none. */
export const heldVariable = 'GODOT_DEV_SLOTS_HELD'

/** The variable naming the GPU lease grant a launch runs inside. */
export const gpuHeldVariable = 'GODOT_DEV_GPU_HELD'

/**
 * A pool to take slots of: where its records live, its size and where that came from, the variable
 * a launch's processes inherit a grant through, and what a waiter waits for, for its message (`3 of
 * the 8 engine slots`).
 */
export interface Pool {
  readonly directory: string
  readonly size: number
  readonly source: string
  readonly variable: string
  readonly wanted: (slots: number) => string
  /** What a job waiting for it is marked waiting for: engine slots, or the GPU lease. */
  readonly kind: 'engine' | 'gpu'
}

/**
 * The repository's engine slot pool, which every checkout and every tool shares: each headless
 * Godot or Blender process takes a slot. Its size is `configured`, the calling tool's setting,
 * unless GODOT_DEV_SLOTS overrides it; each caller admits by its own size.
 */
export function repositoryPool(ws: Workspace, configured?: Readonly<SizeSetting>): Pool {
  const { size, source } = poolSize(configured)
  return {
    directory: poolDirectory(ws),
    size,
    source,
    variable: heldVariable,
    wanted: (slots) => `${slots} of the ${size} engine slots`,
    kind: 'engine',
  }
}

/** Reads one holder or waiter record; undefined mid-write or once removed. */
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
      const path = join(directory, name)
      const record = readRecord(path)
      if (record === undefined) return []
      return [holderGone(path, record) ? { ...record, stale: true as const } : record]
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
 * forgetting the watches of records gone from it.
 */
export function reap(directory: string): SlotHolder[] {
  mkdirSync(directory, { recursive: true })
  const live: SlotHolder[] = []
  const names = readdirSync(directory)
  forgetVanishedWatches(directory, names)
  for (const name of names) {
    const path = join(directory, name)
    const record = readRecord(path)
    if (record !== undefined && !holderGone(path, record)) live.push(record)
    else if (record !== undefined || isOld(path)) reapRecord(path)
  }
  return live
}

/** How many slots the records hold together. */
export const sum = (list: readonly SlotHolder[]): number =>
  list.reduce((total, r) => total + r.slots, 0)
/** Whether `a` came before `b` in the queue: the earlier, then the lower token. */
export const before = (a: SlotHolder, b: SlotHolder): boolean =>
  a.since < b.since || (a.since === b.since && a.token < b.token)

/** A pool as it stands: its size and setting, what is held and free, its holders and waiters. */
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
export function poolStatus(pool: Pool): PoolStatus {
  const { directory, size, source } = pool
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

/**
 * Who holds the pool, one entry a process and job, since its first grant: `verify (job ID, pid 42,
 * since T) in the main checkout: 4`.
 */
export function describeHolders(ws: Workspace, holders: readonly SlotHolder[]): string {
  const groups = new Map<
    string,
    { slots: number; since: string; label: (since: string) => string }
  >()
  for (const holder of holders) {
    const place = relative(ws.mainRoot, holder.checkout) || 'the main checkout'
    const job = holder.job !== null && holder.job !== '' ? `job ${holder.job}, ` : ''
    const key = `${holder.operation}|${job}|${String(holder.pid)}|${place}`
    const group = groups.get(key)
    groups.set(key, {
      slots: (group?.slots ?? 0) + holder.slots,
      since: group !== undefined && group.since < holder.since ? group.since : holder.since,
      label: (since) =>
        `${holder.operation} (${job}pid ${String(holder.pid)}, since ${since}) in ${place}`,
    })
  }
  return groups.size > 0
    ? [...groups.values()].map((g) => `${g.label(g.since)}: ${g.slots}`).join('; ')
    : 'nothing'
}

/** The machine's GPU pool, which every repository and tool shares (gpu-lease.ts). */
export function gpuPool(): Pool {
  return {
    directory: join(poolsRoot(), 'gpu'),
    size: 2,
    source: 'the graphics card, two pictures at once or one timed run',
    variable: gpuHeldVariable,
    wanted: () => 'the GPU',
    kind: 'gpu',
  }
}

/** What a pool's live holders and waiters are, for a message: `X hold (3 of 8 held, ...)`. */
function describeHeld(ws: Workspace, given: Pool): string {
  const pool = poolStatus(given)
  return `${describeHolders(
    ws,
    pool.holders.filter((h) => h.stale !== true),
  )} hold (${pool.held} of ${pool.size} held, ${pool.waiting.length} launches queued)`
}

/**
 * Why a job waits, for a message: `waiting since T for 3 engine slots, which X hold (pool of 8)`,
 * and for the GPU lease, which Y hold, while a launch of it waits for that.
 */
export function describeWait(
  ws: Workspace,
  given: Pool,
  waiting: Readonly<{ slots: number; since: string; gpu?: boolean | undefined }>,
): string {
  const parts = [
    ...(waiting.slots > 0
      ? [
          `${waiting.slots} engine slot${waiting.slots === 1 ? '' : 's'}, which ${describeHeld(ws, given)}`,
        ]
      : []),
    ...(waiting.gpu === true ? [`the GPU lease, which ${describeHeld(ws, gpuPool())}`] : []),
  ]
  return `waiting since ${waiting.since} for ${parts.join(', and for ')}`
}

/** The pool for `doctor`: its size, who holds it and who waits, by checkout, command and job. */
export function poolReport(ws: Workspace, given: Pool): unknown {
  const pool = poolStatus(given)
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
