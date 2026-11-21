// The machine's engine slot pools as they stand: where they live, their size, who holds slots and
// who waits (their records are pool-record.ts), described for messages and `doctor`. Godot and
// Blender runs take slots of the same pool: a repository's, shared by its checkouts and by every
// tool. Taking and giving back slots is slots.ts.

import { createHash } from 'node:crypto'
import { availableParallelism, homedir, totalmem } from 'node:os'
import { basename, join, relative } from 'node:path'

import type { FloorWaiting } from './job-store.ts'
import { availableBytes, gigabytes, gib } from './memory.ts'
import { gpuSize } from './gpu-size.ts'
import type { OwnBudget } from './pool-budget.ts'
import type { PoolKind } from './pool-kind.ts'
import { before, holds, records, sum, type PoolRecord, type SlotHolder } from './pool-record.ts'
import { ToolError } from './tool-error.ts'
import type { Workspace } from './workspace.ts'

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

/** The variable naming the memory claim a launch runs inside (memory-lease.ts). */
export const memoryHeldVariable = 'GODOT_DEV_MEMORY_HELD'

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
  /** An amount of it for messages: a count of slots, or bytes as `24 GB`. */
  readonly amount: (slots: number) => string
  /** What a job waiting for it is marked waiting for: engine slots, the GPU lease, or memory. */
  readonly kind: PoolKind
  /**
   * Strictly first come first served: while launches queue, only the first of them is admitted, so
   * none starts before an earlier one even when it would fit (memory).
   */
  readonly strict?: true
  /**
   * Every launch must judge the pool by one budget, this launch's own: each record carries the one
   * its launch judges by, settled under the pool's lock (pool-budget.ts) (memory).
   */
  readonly budget?: OwnBudget
  /**
   * The cap of the run this launch admits, which its record carries beside its claim, for a pool
   * whose launches claim less than they may use (memory).
   */
  readonly limit?: number
  /**
   * Each launch sizes the pool for itself and its record names the size it judged by (`of`), so a
   * record that took all of its size holds the whole pool whatever size another launch judges by;
   * a record naming none judged it by this, an older build's size (the GPU lease: 2).
   */
  readonly unsized?: number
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
    amount: String,
    kind: 'engine',
  }
}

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
  const holders = records(join(directory, 'holders'), pool.unsized)
  const held = sum(
    holders.filter((h) => h.stale !== true),
    size,
  )
  return {
    directory,
    size,
    source,
    held,
    free: Math.max(0, size - held),
    holders,
    waiting: records(join(directory, 'waiting'), pool.unsized).toSorted((a, b) => (before(a, b) ? -1 : 1)),
  }
}

/** A pool's size and how it writes an amount of itself, which describing its holders needs. */
export type Measure = Pick<Pool, 'size' | 'amount'>

/** One process and job's grants of a pool, as describeHolders gathers them. */
type HolderGroup = Readonly<{
  slots: number
  limit: number | undefined
  since: string
  label: (since: string) => string
}>

/** `group` with `holder`'s grant added: its amount and limit summed, the earlier since kept. */
function joinGroup(
  group: HolderGroup | undefined,
  holder: SlotHolder,
  measure: Measure,
  label: HolderGroup['label'],
): HolderGroup {
  const base = group ?? { slots: 0, limit: undefined, since: holder.since, label }
  return {
    slots: base.slots + holds(holder, measure.size),
    limit: holder.limit === undefined ? base.limit : (base.limit ?? 0) + holder.limit,
    since: base.since < holder.since ? base.since : holder.since,
    label,
  }
}

/** A group as describeHolders writes it: `<label>: 9 GB (limit 24 GB)`. */
const groupText = (g: HolderGroup, measure: Measure): string =>
  `${g.label(g.since)}: ${measure.amount(g.slots)}${g.limit === undefined ? '' : ` (limit ${measure.amount(g.limit)})`}`

/**
 * Who holds the pool, one entry a process and job, since its first grant: `verify (job ID, pid 42,
 * since T) in the main checkout: 4`, or `: 6 GB (limit 8 GB)` of memory.
 */
export function describeHolders(
  ws: Workspace,
  holders: readonly SlotHolder[],
  measure: Measure,
): string {
  const groups = new Map<string, HolderGroup>()
  for (const holder of holders) {
    const place = relative(ws.mainRoot, holder.checkout) || 'the main checkout'
    const job = holder.job !== null && holder.job !== '' ? `job ${holder.job}, ` : ''
    const key = `${holder.operation}|${job}|${String(holder.pid)}|${place}`
    const label = (since: string) =>
      `${holder.operation} (${job}pid ${String(holder.pid)}, since ${since}) in ${place}`
    groups.set(key, joinGroup(groups.get(key), holder, measure, label))
  }
  return groups.size > 0
    ? [...groups.values()].map((g) => groupText(g, measure)).join('; ')
    : 'nothing'
}

/**
 * The machine's GPU pool, which every repository and tool shares (gpu-lease.ts), sized to the card
 * (gpu-size.ts). Builds before #230 sized it 2 and named no size in their records.
 */
export function gpuPool(): Pool {
  const { size, source } = gpuSize()
  return {
    directory: join(poolsRoot(), 'gpu'),
    size,
    source,
    unsized: 2,
    variable: gpuHeldVariable,
    wanted: () => 'the GPU',
    amount: String,
    kind: 'gpu',
  }
}

/** The variable that sets the memory pool's size in gigabytes; 0 turns memory admission off. */
export const memoryBudgetVariable = 'GODOT_DEV_MEMORY_BUDGET_GB'

/** What the machine keeps outside engine runs' claims by default: the desktop, the tools, the rest. */
const reserveBytes = 4 * gib

/** An amount of memory for messages: `24 GB`. */
const memoryAmount = (bytes: number): string => `${gigabytes(bytes)} GB`

/**
 * The memory pool's budget in bytes as this process sets it: GODOT_DEV_MEMORY_BUDGET_GB, a finite
 * number of gigabytes of at least 0 (0 turns admission off), else RAM less 4 GB; 0 usable bytes on
 * a host with no more RAM than the reserve, so every capped run there takes all of it and runs
 * alone.
 */
function ownBudget(): OwnBudget {
  const value = setting(memoryBudgetVariable)
  if (value !== undefined) {
    const forced = Number(value)
    if (!Number.isFinite(forced) || forced < 0)
      throw new ToolError(
        'INVALID_ARGUMENT',
        `${memoryBudgetVariable} is ${value}: set it to a number of gigabytes of at least 0 (0 turns memory admission off), or unset it for RAM less ${memoryAmount(reserveBytes)}.`,
        { [memoryBudgetVariable]: value },
      )
    if (forced === 0)
      return {
        size: 0,
        source: `${memoryBudgetVariable}=0, memory admission off`,
        off: true,
        forced: true,
      }
    return { size: Math.round(forced * gib), source: memoryBudgetVariable, forced: true }
  }
  const ram = totalmem()
  return {
    size: Math.max(0, ram - reserveBytes),
    source:
      ram <= reserveBytes
        ? `${memoryAmount(ram)} of RAM, no more than the ${memoryAmount(reserveBytes)} reserve, so every capped run runs alone (${memoryBudgetVariable} sets a budget)`
        : `${memoryAmount(ram)} of RAM less ${memoryAmount(reserveBytes)}`,
    forced: false,
  }
}

/**
 * The budget the memory pool is judged by, for reports: its live holders' and waiters' while it has
 * any, unless this process sets its own, else its own. Admission settles it again under the lock.
 */
function memoryBudget(directory: string, own: OwnBudget): { size: number; source: string } {
  if (own.forced) return own
  const active = [
    ...records(join(directory, 'holders')),
    ...records(join(directory, 'waiting')),
  ].find((r) => r.stale !== true && r.budget !== undefined)?.budget
  return active ?? own
}

/**
 * The machine's engine memory, which every repository and tool shares (memory-lease.ts): its slots
 * are bytes, and a capped engine run claims what it is expected to use of them while it runs, its
 * record carrying its cap, `limitBytes`, beside. Every launch judges it by one size and only the
 * first in its queue is admitted.
 */
export function memoryPool(limitBytes?: number): Pool {
  const directory = join(poolsRoot(), 'memory')
  const own = ownBudget()
  const { size, source } = memoryBudget(directory, own)
  return {
    directory,
    size,
    source,
    variable: memoryHeldVariable,
    wanted: (bytes) =>
      `${memoryAmount(bytes)} of the machine's ${memoryAmount(size)} engine memory${limitBytes === undefined ? '' : ` (its claim; its limit is ${memoryAmount(limitBytes)})`}`,
    amount: memoryAmount,
    kind: 'memory',
    strict: true,
    budget: own,
    ...(limitBytes === undefined ? {} : { limit: limitBytes }),
  }
}

/** What a pool's live holders and waiters are, for a message: `X hold (3 of 8 held, ...)`. */
function describeHeld(ws: Workspace, given: Pool): string {
  const pool = poolStatus(given)
  return `${describeHolders(
    ws,
    pool.holders.filter((h) => h.stale !== true),
    given,
  )} hold (${given.amount(pool.held)} of ${given.amount(pool.size)} held, ${pool.waiting.length} launches queued)`
}

/**
 * Why a job waits, for a message: `waiting since T for 3 engine slots, which X hold (pool of 8)`,
 * and for the GPU lease or engine memory, which Y hold, or the memory floor, while a launch of it
 * waits for that.
 */
export function describeWait(
  ws: Workspace,
  given: Pool,
  waiting: Readonly<{
    slots: number
    since: string
    gpu?: boolean | undefined
    memory?: number | undefined
    floor?: Readonly<FloorWaiting> | undefined
  }>,
): string {
  const memory = memoryPool()
  const parts = [
    ...(waiting.slots > 0
      ? [
          `${waiting.slots} engine slot${waiting.slots === 1 ? '' : 's'}, which ${describeHeld(ws, given)}`,
        ]
      : []),
    ...(waiting.gpu === true ? [`the GPU lease, which ${describeHeld(ws, gpuPool())}`] : []),
    ...(waiting.memory !== undefined && waiting.memory > 0
      ? [`${memory.amount(waiting.memory)} of engine memory, which ${describeHeld(ws, memory)}`]
      : []),
    ...(waiting.floor === undefined
      ? []
      : [
          `the ${waiting.floor.floorGB} GB of available memory an engine run needs to start (${waiting.floor.setting}), with ${gigabytes(availableBytes())} GB available`,
        ]),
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
    amount: given.amount(holds(r, pool.size)),
    ...(r.limit === undefined ? {} : { limit: given.amount(r.limit) }),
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
    summary: `${given.amount(pool.held)} of ${given.amount(pool.size)} held by ${describeHolders(
      ws,
      pool.holders.filter((h) => h.stale !== true),
      given,
    )}; ${pool.waiting.filter((w) => w.stale !== true).length} launches waiting`,
    holders: pool.holders.map((r) => entry(r)),
    waiting: pool.waiting.map((r) => entry(r)),
  }
}
