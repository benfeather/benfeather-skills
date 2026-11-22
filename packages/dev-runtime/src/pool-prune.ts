// Pruning the repository pools nothing uses. Each repository's engine slot pool is a folder under
// poolsRoot() that the first launch makes and nothing removes, so one is left for every checkout
// an agent ever ran an engine in, throwaway projects in /tmp among them. A pool holds nothing but
// its live holders' and waiters' records: one with none is made again by the next launch that
// needs it, so removing it loses nothing. The machine's shared pools (gpu, memory, editor-ports)
// are never touched.

import { existsSync, readdirSync, rmdirSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'

import { errorCode } from './error-code.ts'
import { newOwner, releaseLock, takeLock } from './lock-dir.ts'
import { reap, recordedRoot, rootFile } from './pool-record.ts'
import { poolsRoot } from './slot-pool.ts'

/** A repository pool's folder name: `<basename>-<12 hex digits of its main checkout's hash>`. */
const repositoryName = /^.+-[\da-f]{12}$/u

/** The machine's pools, which every repository shares: never pruned, whatever their name. */
const shared = new Set(['gpu', 'memory', 'editor-ports'])

/** How long a pool that records no checkout (one made before it did) stays unused before pruning. */
export const legacyIdleMs = 24 * 60 * 60 * 1000

/** Errors that mean another process changed the pool meanwhile: it is left for the next prune. */
const raced = new Set(['ENOENT', 'ENOTEMPTY', 'EEXIST'])

/**
 * When the pool last changed: a record joining or leaving its holders or waiters, which every
 * launch admitted or queued makes. Not the pool's own folder, which taking its lock changes; that
 * only when it has neither, as a pool a prune left half done.
 */
function lastChange(directory: string): number {
  const times = [join(directory, 'holders'), join(directory, 'waiting')].flatMap((path) => {
    try {
      return [statSync(path).mtimeMs]
    } catch (error) {
      if (errorCode(error) === 'ENOENT') return []
      throw error
    }
  })
  return times.length > 0 ? Math.max(...times) : statSync(directory).mtimeMs
}

/**
 * Whether the pool is one to prune, records aside: its recorded checkout is gone, or it records
 * none and has not changed for legacyIdleMs.
 */
function abandoned(directory: string, now: number): boolean {
  const root = recordedRoot(directory)
  if (root !== undefined) return !existsSync(root)
  return now - lastChange(directory) >= legacyIdleMs
}

/** Removes an empty folder; false when it is not empty or already gone. */
function removeEmpty(path: string): boolean {
  try {
    rmdirSync(path)
    return true
  } catch (error) {
    if (raced.has(errorCode(error) ?? '')) return false
    throw error
  }
}

/**
 * Empties an abandoned pool under its lock: false when the lock is taken (a launch is admitting),
 * the pool has a live holder or waiter, or a record too new to judge stays.
 */
function emptyPool(directory: string, now: number): boolean {
  const lock = join(directory, 'lock')
  const owner = newOwner('prune pools')
  try {
    if (!takeLock(lock, owner)) return false
  } catch (error) {
    // Another prune removed the pool meanwhile.
    if (errorCode(error) === 'ENOENT') return false
    throw error
  }
  try {
    if (!abandoned(directory, now)) return false
    const holders = join(directory, 'holders')
    const waiting = join(directory, 'waiting')
    if (reap(holders).length > 0 || reap(waiting).length > 0) return false
    if (!removeEmpty(holders) || !removeEmpty(waiting)) return false
    // Last, so a pool left half pruned is still judged by the checkout it records.
    rmSync(join(directory, rootFile), { force: true })
    return true
  } finally {
    releaseLock(lock, owner.token)
  }
}

/**
 * Removes the repository pools nothing uses from poolsRoot(): each with no live holder or waiter
 * whose recorded main checkout no longer exists, or which records none (made before pools recorded
 * it) and has been unused for a day. It judges each under the pool's lock, skips one whose lock is
 * taken, and removes the folder only once it is empty, so a launch racing it either admits first
 * and keeps the pool, or makes it again and records its checkout afresh. The shared pools (gpu,
 * memory, editor-ports) and anything not named as a repository pool stay. Returns the names it
 * removed.
 */
export function prunePools(now = Date.now()): string[] {
  const base = poolsRoot()
  let entries
  try {
    entries = readdirSync(base, { withFileTypes: true })
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return []
    throw error
  }
  return entries
    .filter((e) => e.isDirectory() && !shared.has(e.name) && repositoryName.test(e.name))
    .map((e) => e.name)
    .filter((name) => {
      const directory = join(base, name)
      return abandoned(directory, now) && emptyPool(directory, now) && removeEmpty(directory)
    })
}
