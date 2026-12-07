// Removing a pool's folder once nothing uses it, such as a throwaway checkout's own engine pool.

import { existsSync, readdirSync, rmdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'

import { releaseLock, takeLock } from './lock-dir.ts'
import { newOwner } from './lock-owner.ts'
import { poolFolder } from './pool-folder.ts'
import type { Pool } from './slot-pool.ts'

/**
 * Removes `pool`'s folder when no live process holds or waits for it, judged under its lock; the
 * records of processes that are gone go with it. A pool whose lock another holds, one with a live
 * holder or waiter, and one a launch wrote to after the lock was given up are kept.
 *
 * @returns Whether the folder is gone.
 * @param pool - The pool's folder, and what an unsized record judges it by.
 */
export function removePool(pool: Pick<Pool, 'directory' | 'unsized'>): boolean {
  if (!existsSync(pool.directory)) return true
  const lock = join(pool.directory, 'lock')
  const owner = newOwner('remove the pool')
  if (!takeLock(lock, owner)) return false
  try {
    const folder = poolFolder(pool)
    if (folder.live('holders').length > 0 || folder.live('waiting').length > 0) return false
    for (const name of readdirSync(pool.directory))
      if (name !== 'lock') rmSync(join(pool.directory, name), { recursive: true, force: true })
  } finally {
    releaseLock(lock, owner.token)
  }
  try {
    // Not recursive: a launch that took the lock since keeps what it wrote.
    rmdirSync(pool.directory)
    return true
  } catch {
    return false
  }
}
