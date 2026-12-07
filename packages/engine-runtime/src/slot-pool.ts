// The machine's engine slot pools: where they live and their size. Godot and Blender runs take slots
// of the same pool: a repository's, shared by its checkouts and by every tool. Who holds slots and
// who waits is pool-status.ts, described for messages in describe-holders.ts and for `doctor` in
// pool-report.ts; taking and giving back slots is slots.ts.

import { createHash } from 'node:crypto'
import { availableParallelism, homedir } from 'node:os'
import { basename, join } from 'node:path'

import { mainCheckout } from './main-checkout.ts'
import { ownEnv } from './own-env.ts'
import type { OwnBudget } from './pool-budget.ts'
import type { PoolKind } from './pool-kind.ts'
import type { Workspace } from './workspace.ts'

/**
 * An environment variable's value, when it is set to something.
 * @param name - The variable.
 * @returns Its value, or undefined.
 */
function setting(name: string): string | undefined {
  const value = ownEnv()[name]
  return value === undefined || value === '' ? undefined : value
}

/**
 * Where the machine's pools live, its engine-runtime state: ENGINE_RUNTIME_STATE_DIR, else
 * engine-runtime in the user's state folder (XDG_STATE_HOME, else ~/.local/state), which no cache
 * cleaner wipes from under a live lease.
 * @returns The folder.
 */
export function poolsRoot(): string {
  return (
    setting('ENGINE_RUNTIME_STATE_DIR') ??
    join(setting('XDG_STATE_HOME') ?? join(homedir(), '.local', 'state'), 'engine-runtime')
  )
}

/**
 * The pool every checkout of this repository shares, keyed by the main checkout's path: the same
 * for a tool at the repository's root and one in a project subfolder of it.
 * @param ws - The checkout.
 * @param base - The pools folder.
 * @returns The pool's folder.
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

/**
 * This process's place: poolsRoot and its own environment.
 * @returns The place.
 */
export const here = (): PoolPlace => ({ root: poolsRoot(), env: ownEnv() })

/**
 * The pool's size and where it came from: GODOT_DEV_SLOTS, the tool's setting, or half the cores.
 * @param configured - The tool's setting, if any.
 * @param env - The environment that may set GODOT_DEV_SLOTS.
 * @returns The size and its source.
 */
export function poolSize(
  configured?: Readonly<SizeSetting>,
  env: PoolPlace['env'] = ownEnv(),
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
 * @param ws - The checkout.
 * @param configured - The tool's setting, if any.
 * @param place - The pools folder and the environment.
 * @returns The pool.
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
