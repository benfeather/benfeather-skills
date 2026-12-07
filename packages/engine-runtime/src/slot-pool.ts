// The machine's engine slot pools: where they live and their size. Godot and Blender runs take slots
// of the same pool: a repository's, shared by its checkouts and by every tool. Who holds slots and
// who waits is pool-status.ts, described for messages in describe-holders.ts and for `doctor` in
// pool-report.ts; taking and giving back slots is slots.ts.

import { createHash } from 'node:crypto'
import { availableParallelism, homedir, totalmem } from 'node:os'
import { basename, join } from 'node:path'

import { mainCheckout } from './main-checkout.ts'
import { gigabytes, gib, memoryReserveBytes as reserveBytes } from './memory.ts'
import type { OwnBudget } from './pool-budget.ts'
import type { PoolKind } from './pool-kind.ts'
import { readRecords } from './read-records.ts'
import { refusalError } from './refusal.ts'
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

/**
 * The pool every checkout of this repository shares, keyed by the main checkout's path: the same
 * for a tool at the repository's root and one in a project subfolder of it.
 */
export function poolDirectory(ws: Workspace, base: string = poolsRoot()): string {
  const main = mainCheckout(ws)
  const key = createHash('sha256').update(main).digest('hex').slice(0, 12)
  return join(base, `${basename(main)}-${key}`)
}

/** A tool's own setting of the pool's size, and its name for messages (`engine.slots`). */
export interface SizeSetting {
  readonly slots: number | undefined
  readonly source: string
}

/** Where a pool is built from: the machine's pools folder and the environment that sizes it. */
export type PoolPlace = Readonly<{
  root: string
  env: Readonly<Record<string, string | undefined>>
}>

/** This process's place: poolsRoot and its own environment. */
const here = (): PoolPlace => ({ root: poolsRoot(), env: process.env })

/** The pool's size and where it came from: GODOT_DEV_SLOTS, the tool's setting, or half the cores. */
export function poolSize(
  configured?: Readonly<SizeSetting>,
  env: PoolPlace['env'] = process.env,
): { size: number; source: string } {
  const forced = Number(env['GODOT_DEV_SLOTS'])
  if (Number.isInteger(forced) && forced >= 1) return { size: forced, source: 'GODOT_DEV_SLOTS' }
  if (configured?.slots !== undefined) return { size: configured.slots, source: configured.source }
  const cores = availableParallelism()
  return { size: Math.max(2, Math.floor(cores / 2)), source: `half of ${cores} cores` }
}

/**
 * A pool to take slots of: where its records live, its size and where that came from, and what a
 * waiter waits for, for its message (`3 of the 8 engine slots`).
 */
export interface Pool {
  readonly directory: string
  readonly size: number
  readonly source: string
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
  /** Whether, just now, only one launch may hold the pool at a time (the GPU, a game open). */
  readonly single?: () => boolean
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
   * record that took all of its size holds the whole pool whatever size another launch judges by; a
   * record naming none judged it by this, an older build's size (the GPU lease: 2).
   */
  readonly unsized?: number
}

/**
 * The repository's engine slot pool, which every checkout and every tool shares: each headless
 * Godot or Blender process takes a slot. Its size is `configured`, the calling tool's setting,
 * unless GODOT_DEV_SLOTS overrides it; each caller admits by its own size.
 */
export function repositoryPool(
  ws: Workspace,
  configured?: Readonly<SizeSetting>,
  place: PoolPlace = here(),
): Pool {
  const { size, source } = poolSize(configured, place.env)
  return {
    directory: poolDirectory(ws, place.root),
    size,
    source,
    wanted: (slots) => `${slots} of the ${size} engine slots`,
    amount: String,
    kind: 'engine',
  }
}

/** A pool's size and how it writes an amount of itself, which describing its holders needs. */
export type Measure = Pick<Pool, 'size' | 'amount'>

/** The variable that sets the memory pool's size in gigabytes; 0 turns memory admission off. */
const memoryBudgetVariable = 'GODOT_DEV_MEMORY_BUDGET_GB'

/** An amount of memory for messages: `24 GB`. */
const memoryAmount = (bytes: number): string => `${gigabytes(bytes)} GB`

/**
 * The memory pool's budget in bytes as this process sets it: GODOT_DEV_MEMORY_BUDGET_GB, a finite
 * number of gigabytes of at least 0 (0 turns admission off), else RAM less 4 GB; 0 usable bytes on
 * a host with no more RAM than the reserve, so every capped run there takes all of it and runs
 * alone.
 */
function ownBudget(env: PoolPlace['env']): OwnBudget {
  const given = env[memoryBudgetVariable]
  const value = given === '' ? undefined : given
  if (value !== undefined) {
    const forced = Number(value)
    // A count of bytes past the safe integers (1e300 GB) is no budget: it reads Infinity, and
    // serialises to null in the records every launch judges the pool by.
    if (!(forced >= 0) || !Number.isSafeInteger(Math.round(forced * gib))) throw badBudget(value)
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

/** The refusal of a budget setting that is no whole number of bytes of at least 0. */
function badBudget(value: string) {
  const instead = `Set ${memoryBudgetVariable} to a number of gigabytes of at least 0 that the machine could hold (0 turns memory admission off), or unset it for RAM less ${memoryAmount(reserveBytes)}.`
  return refusalError(
    'INVALID_ARGUMENT',
    `${memoryBudgetVariable} is ${value}, which is no budget of engine memory. ${instead}`,
    { refused: `the engine memory budget ${memoryBudgetVariable}=${value}`, heldBy: [], instead },
    { legacy: { [memoryBudgetVariable]: value } },
  )
}

/**
 * The budget the memory pool is judged by, for reports: its live holders' and waiters' while it has
 * any, unless this process sets its own, else its own. Admission settles it again under the lock.
 */
function memoryBudget(directory: string, own: OwnBudget): { size: number; source: string } {
  if (own.forced) return own
  const active = [
    ...readRecords(join(directory, 'holders')),
    ...readRecords(join(directory, 'waiting')),
  ].find((r) => r.stale !== true && r.budget !== undefined)?.budget
  return active ?? own
}

/**
 * The machine's engine memory, which every repository and tool shares (memory-lease.ts): its slots
 * are bytes, and a capped engine run claims what it is expected to use of them while it runs, its
 * record carrying its cap, `limitBytes`, beside. Every launch judges it by one size and only the
 * first in its queue is admitted.
 */
export function memoryPool(limitBytes?: number, place: PoolPlace = here()): Pool {
  const directory = join(place.root, 'memory')
  const own = ownBudget(place.env)
  const { size, source } = memoryBudget(directory, own)
  return {
    directory,
    size,
    source,
    wanted: (bytes) =>
      `${memoryAmount(bytes)} of the machine's ${memoryAmount(size)} engine memory${limitBytes === undefined ? '' : ` (its claim; its limit is ${memoryAmount(limitBytes)})`}`,
    amount: memoryAmount,
    kind: 'memory',
    strict: true,
    budget: own,
    ...(limitBytes === undefined ? {} : { limit: limitBytes }),
  }
}
