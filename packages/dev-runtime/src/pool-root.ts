// The main checkout a repository pool belongs to, recorded in its folder so pruning (pool-prune.ts)
// can tell when that checkout is gone.

import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { errorCode } from './error-code.ts'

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
