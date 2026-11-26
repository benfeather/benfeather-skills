// Locks as directories: taking one is an atomic mkdir, its owner.json names the holder, and a lock
// whose holder died is taken over. The slot pool's admission lock (mutex) is one; godot-dev's
// checkout lease is built on the same primitives.

import { randomUUID } from 'node:crypto'
import {
  linkSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'

import { beatRecord } from './beat-record.ts'
import { errorCode } from './error-code.ts'
import { heartbeatWatches } from './heartbeat-watches.ts'
import { holderGone } from './holder-gone.ts'
import { processRecord } from './process-record.ts'
import { abandonedMs, enterRecovery } from './recovery-guard.ts'
import { ownerOf, refusalError } from './refusal.ts'

/** Who holds a lock: its process, a token for this take, its command and when it took it. */
export interface LockOwner {
  readonly pid: number
  readonly identity: string
  /** The pid namespace `pid` was recorded in; absent in records written before it. */
  readonly namespace?: string
  readonly token: string
  readonly command: string
  readonly startedAt: string
}

/** This process as the owner of a new take, for `command`. */
export function newOwner(command: string): LockOwner {
  return {
    ...processRecord(process.pid),
    token: randomUUID(),
    command,
    startedAt: new Date().toISOString(),
  }
}

/** The beats of the locks this process has taken, by directory and token, each with its stop. */
const beats = new Map<string, () => void>()

/** Gives the lock up, only while the take `token` still holds it. */
export function releaseLock(directory: string, token: string): void {
  // Its beat first: once it is gone, another's take is no loss of this one.
  beats.get(`${directory}\0${token}`)?.()
  beats.delete(`${directory}\0${token}`)
  try {
    const current = JSON.parse(readFileSync(join(directory, 'owner.json'), 'utf8')) as LockOwner
    if (current.token !== token) return
    rmSync(directory, { recursive: true, force: true })
    heartbeatWatches.delete(join(directory, 'owner.json'))
  } catch {
    /* Already recovered or released. */
  }
}

/**
 * Removes the lock taken as `stale` (or, undefined, one with no owner yet), judged dead. Recovery
 * runs under a short mutex of its own, which re-reads the owner: another waiter may have recovered
 * that take and taken the lock afresh since this one judged it, and a fresh take is never moved.
 */
export function recoverLock(directory: string, stale: LockOwner | undefined): void {
  const recovery = enterRecovery(`${directory}.recovering`)
  if (recovery === undefined) return
  let tombstone: string | undefined
  try {
    // A take judged abandoned (no owner yet) must still be ownerless and abandoned: a fresh taker
    // may be between its mkdir and its owner write.
    const taken =
      stale === undefined ? !isAbandoned(directory) : readOwner(directory)?.token !== stale.token
    // A recovery that stalled past its guard's 5 s may have lost the guard to the next one.
    if (taken || !recovery.owns()) return
    tombstone = `${directory}.stale-${randomUUID()}`
    renameSync(directory, tombstone)
    heartbeatWatches.delete(join(directory, 'owner.json'))
  } catch (error) {
    // Its holder, judged dead wrongly, released it meanwhile.
    if (errorCode(error) !== 'ENOENT') throw error
  } finally {
    recovery.leave()
  }
  // Outside the guard, which the rename alone needs, so it is held for moments.
  if (tombstone !== undefined) rmSync(tombstone, { recursive: true, force: true })
}

/**
 * Whether a lock has had no owner.json for 5 s, so its taker died writing it. A lock its holder
 * releases while this looks (as the slot pool's is, many times a second) is gone, not abandoned:
 * the next take has it.
 */
export function isAbandoned(directory: string): boolean {
  try {
    return Date.now() - statSync(directory).mtimeMs > abandonedMs
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return false
    throw error
  }
}

/**
 * Whether a lock's holder is gone: dead, or never wrote its owner.json. A holder in a pid namespace
 * this process can't see is dead once its owner.json, which it touches while it holds, goes stale.
 */
export function isStale(directory: string, current: LockOwner | undefined): boolean {
  if (current === undefined) return isAbandoned(directory)
  return holderGone(join(directory, 'owner.json'), current)
}

/**
 * Takes the lock for `owner` when it is free; false when another holds it. Should another take it
 * from this holder before it is released (a waiter that judged it dead), `lost` is called.
 */
export function takeLock(directory: string, owner: LockOwner, lost?: () => void): boolean {
  try {
    mkdirSync(directory)
  } catch (error) {
    if (errorCode(error) === 'EEXIST') return false
    throw error
  }
  return claimLock(directory, owner, lost)
}

/**
 * Writes `owner` into the lock directory just made, unless the take was lost: a slow taker's
 * directory can pass for abandoned, so a waiter may recover it (ENOENT) and another take it before
 * this write lands (EEXIST). The hard link never replaces an owner.json, so one take holds.
 */
function claimLock(directory: string, owner: LockOwner, lost: (() => void) | undefined): boolean {
  const file = join(directory, 'owner.json')
  const temp = `${file}.${randomUUID()}.tmp`
  try {
    writeFileSync(temp, `${JSON.stringify(owner, null, 2)}\n`, { mode: 0o600 })
    linkSync(temp, file)
    beats.set(`${directory}\0${owner.token}`, beatRecord(file, owner.token, lost))
    return true
  } catch (error) {
    const code = errorCode(error)
    if (code === 'ENOENT' || code === 'EEXIST') return false
    throw error
  } finally {
    // Only the temporary file is surely this take's: the directory may now be another's.
    rmSync(temp, { force: true })
  }
}

/** The owner recorded in `file` of a lock directory, or undefined while it is being written. */
export function readOwner(directory: string, file = 'owner.json'): LockOwner | undefined {
  try {
    return JSON.parse(readFileSync(join(directory, file), 'utf8')) as LockOwner
  } catch {
    // The writer may still be creating owner.json.
    return undefined
  }
}

/**
 * A lock held for moments, such as the slot pool's admission: waits silently, taking it over from a
 * holder that died. Returns its release. Past `deadline` (performance.now; by default never) it
 * fails RESOURCE_BUSY naming the holder, after one try, so a deadline already passed still takes a
 * free lock.
 */
export async function mutex(
  directory: string,
  command: string,
  signal?: AbortSignal,
  deadline = Number.POSITIVE_INFINITY,
): Promise<() => void> {
  const owner = newOwner(command)
  for (;;) {
    signal?.throwIfAborted()
    if (takeLockIn(directory, owner))
      return () => {
        releaseLock(directory, owner.token)
      }
    const holder = readOwner(directory)
    const stale = isStale(directory, holder)
    if (stale) recoverStale(directory, holder)
    if (stale && takeLockIn(directory, owner))
      return () => {
        releaseLock(directory, owner.token)
      }
    // Checked after a recovery too: one a competing recovery keeps from finishing would otherwise
    // spin past the deadline until that recovery's guard is abandoned.
    if (performance.now() >= deadline) throw busyLock(directory, command, holder)
    await Bun.sleep(stale ? 1 : 10)
  }
}

/**
 * Recovers a dead holder's lock as recoverLock does; a prune (pool-prune.ts) that recovered it and
 * removed the folder first leaves nothing to recover, and the next take makes the folder again.
 */
function recoverStale(directory: string, holder: LockOwner | undefined): void {
  try {
    recoverLock(directory, holder)
  } catch (error) {
    if (errorCode(error) !== 'ENOENT') throw error
  }
}

/**
 * Takes the lock as takeLock does, making the folder it lives in first, and again should it go
 * before the take: pruning (pool-prune.ts) removes a pool's folder, its lock's, once it is empty.
 */
function takeLockIn(directory: string, owner: LockOwner): boolean {
  for (;;) {
    mkdirSync(join(directory, '..'), { recursive: true })
    try {
      return takeLock(directory, owner)
    } catch (error) {
      if (errorCode(error) !== 'ENOENT') throw error
    }
  }
}

/** The RESOURCE_BUSY of a mutex its holder kept past the waiter's deadline. */
function busyLock(directory: string, command: string, holder: LockOwner | undefined) {
  const by = holder ? `${holder.command} (pid ${String(holder.pid)})` : 'a process starting'
  const instead = 'Run it again once the holder lets it go; doctor lists who holds the pools.'
  return refusalError(
    'RESOURCE_BUSY',
    `${command} gave up at its deadline waiting for ${directory}, which ${by} holds. ${instead}`,
    {
      refused: `the lock ${directory}`,
      heldBy: holder ? [ownerOf(holder, directory)] : [],
      instead,
    },
    { legacy: { lock: directory, holder: holder ?? null }, retryable: true },
  )
}
