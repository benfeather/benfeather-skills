// Pruning the repository pools nothing uses. Each repository's engine slot pool is a folder under
// poolsRoot() that the first launch makes and nothing removes, so one is left for every checkout
// an agent ever ran an engine in, throwaway projects in /tmp among them. A pool holds nothing but
// its live holders' and waiters' records and the main checkout it belongs to: one with no live
// record is made again by the next launch that needs it, so removing it loses nothing. Only a pool
// whose recorded checkout is gone is pruned: a pool that records none may belong to a launcher
// built before pools recorded it, still running in a long-lived server, whose admission lock
// cannot make a removed folder again. The machine's shared pools (gpu, memory, editor-ports) are
// never touched.
//
// Pruning is maintenance a job start runs on its way: it never throws, so it can never fail one.

import { randomUUID } from 'node:crypto'
import { existsSync, readdirSync, renameSync, rmSync } from 'node:fs'
import { join } from 'node:path'

import { isStale, newOwner, readOwner, recoverLock, releaseLock, takeLock } from './lock-dir.ts'
import { recordedRoot } from './pool-root.ts'
import { reap } from './reap.ts'
import { poolsRoot } from './slot-pool.ts'

/** A repository pool's folder name: `<basename>-<12 hex digits of its main checkout's hash>`. */
const repositoryName = /^.+-[\da-f]{12}$/u

/** The machine's pools, which every repository shares: never pruned, whatever their name. */
const shared = new Set(['gpu', 'memory', 'editor-ports'])

/**
 * A pool folder being removed, renamed out of its launchers' way to `<pool>.pruned.<32 hex>`: never
 * a pool's own name, which always ends `-<12 hex>`.
 */
const asideName = /\.pruned\.[\da-f]{32}$/u

/** Whether the pool's recorded main checkout is gone; false for one that records none. */
function orphaned(directory: string): boolean {
  const root = recordedRoot(directory)
  return root !== undefined && !existsSync(root)
}

/**
 * Takes the pool's admission lock for pruning without waiting: false while a live process holds it
 * (a launch admitting). One whose holder died is recovered first, as a launch waiting for it
 * would.
 */
function takePoolLock(lock: string, owner: ReturnType<typeof newOwner>): boolean {
  if (takeLock(lock, owner)) return true
  const holder = readOwner(lock)
  if (!isStale(lock, holder)) return false
  recoverLock(lock, holder)
  return takeLock(lock, owner)
}

/**
 * Removes an orphaned pool under its lock: false when the lock is taken, the pool has a live holder
 * or waiter, or it is no longer orphaned. The folder is renamed aside while the lock is held, in
 * one step, so a launch waiting for the lock makes the pool afresh (lock-dir.ts takeLockIn) and
 * never finds one half removed.
 */
function removePool(directory: string): boolean {
  const lock = join(directory, 'lock')
  const owner = newOwner('prune pools')
  if (!takePoolLock(lock, owner)) return false
  let aside: string | undefined
  try {
    if (!orphaned(directory)) return false
    if (reap(join(directory, 'holders')).length > 0) return false
    if (reap(join(directory, 'waiting')).length > 0) return false
    aside = `${directory}.pruned.${randomUUID().replaceAll('-', '')}`
    renameSync(directory, aside)
  } finally {
    releaseLock(lock, owner.token)
  }
  rmSync(aside, { recursive: true, force: true })
  return true
}

/** Whether pruning `name` removed it; any failure leaves it for the next prune. */
function pruned(base: string, name: string): boolean {
  const directory = join(base, name)
  try {
    if (asideName.test(name)) {
      // One a prune that died meanwhile left renamed aside.
      rmSync(directory, { recursive: true, force: true })
      return false
    }
    return orphaned(directory) && removePool(directory)
  } catch {
    // Another prune removed it meanwhile, or it can't be read: it stays for the next prune, and
    // nothing it fails on reaches the job pruning runs for.
    return false
  }
}

/**
 * Removes the repository pools nothing uses from poolsRoot(): each with no live holder or waiter
 * whose recorded main checkout no longer exists. One that records none stays, however long it is
 * idle. It judges each under the pool's lock, recovering one a dead process holds and skipping one
 * a live process holds, so a launch racing it either admits first and keeps the pool, or makes it
 * again and records its checkout afresh. The shared pools (gpu, memory, editor-ports) and anything
 * not named as a repository pool stay. Never throws: a pool it can't judge or remove, as one
 * another prune removes meanwhile, stays for the next. Returns the names it removed.
 */
export function prunePools(): string[] {
  const base = poolsRoot()
  let names: string[]
  try {
    names = readdirSync(base, { withFileTypes: true })
      .filter(
        (e) =>
          e.isDirectory() &&
          !shared.has(e.name) &&
          (repositoryName.test(e.name) || asideName.test(e.name)),
      )
      .map((e) => e.name)
  } catch {
    return []
  }
  return names.filter((name) => pruned(base, name))
}
