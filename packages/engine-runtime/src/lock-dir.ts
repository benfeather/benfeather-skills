// Locks as directories: taking one is an atomic mkdir, its owner.json names the holder, and a lock
// whose holder died is taken over. The slot pool's admission lock (mutex) is one; godot-dev's
// checkout lease is built on the same primitives.

import { randomUUID } from 'node:crypto'
import { linkSync, mkdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { beatRecord } from './beat-record.ts'
import { errorCode } from './error-code.ts'
import { heartbeatWatches } from './heartbeat-watches.ts'
import { holderGone } from './holder-gone.ts'
import { newOwner, readOwner, type LockOwner } from './lock-owner.ts'
import { abandonedMs, enterRecovery } from './recovery-guard.ts'
import { ownerOf, refusalError } from './refusal.ts'

/** The beats of the locks this process has taken, by directory and token, each with its stop. */
const beats = new Map<string, () => void>()

/**
 * Gives the lock up, only while the take `token` still holds it.
 * @param directory - The lock.
 * @param token - The take.
 */
export function releaseLock(directory: string, token: string): void {
  // Its beat first: once it is gone, another's take is no loss of this one.
  beats.get(`${directory}\0${token}`)?.()
  beats.delete(`${directory}\0${token}`)
  try {
    if (readOwner(directory)?.token !== token) return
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
 * @param directory - The lock.
 * @param stale - The owner judged dead, or undefined for none.
 */
export function recoverLock(directory: string, stale: LockOwner | undefined): void {
  const recovery = enterRecovery(`${directory}.recovering`)
  if (recovery === undefined) return
  let tombstone: string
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
    return
  } finally {
    recovery.leave()
  }
  // Outside the guard, which the rename alone needs, so it is held for moments.
  rmSync(tombstone, { recursive: true, force: true })
}

/**
 * Whether a lock has had no owner.json for 5 s, so its taker died writing it. A lock its holder
 * releases while this looks (as the slot pool's is, many times a second) is gone, not abandoned:
 * the next take has it.
 * @param directory - The lock.
 * @returns Whether it is abandoned.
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
 * @param directory - The lock.
 * @param current - Its owner, if it has one yet.
 * @returns Whether the holder is gone.
 */
export function isStale(directory: string, current: LockOwner | undefined): boolean {
  if (current === undefined) return isAbandoned(directory)
  return holderGone(join(directory, 'owner.json'), current)
}

/**
 * Takes the lock for `owner` when it is free; false when another holds it. Should another take it
 * from this holder before it is released (a waiter that judged it dead), `lost` is called.
 * @param directory - The lock.
 * @param owner - The taker.
 * @param lost - What to call should the lock be lost.
 * @returns Whether it was taken.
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
 * @param directory - The lock just made.
 * @param owner - The taker.
 * @param lost - What to call should the lock be lost.
 * @returns Whether the take holds.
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

/**
 * A lock held for moments, such as the slot pool's admission: waits silently, taking it over from a
 * holder that died. Returns its release. Past `deadline` (performance.now; by default never) it
 * fails RESOURCE_BUSY naming the holder, after one try, so a deadline already passed still takes a
 * free lock.
 * @param directory - The lock.
 * @param command - The taker's command, for the holder's name.
 * @param signal - What ends the wait.
 * @param deadline - When to give up, on performance.now's clock.
 * @returns The release.
 */
export async function mutex(
  directory: string,
  command: string,
  signal?: AbortSignal,
  deadline = Number.POSITIVE_INFINITY,
): Promise<() => void> {
  const owner = newOwner(command)
  mkdirSync(join(directory, '..'), { recursive: true })
  for (;;) {
    signal?.throwIfAborted()
    if (takeLock(directory, owner))
      return () => {
        releaseLock(directory, owner.token)
      }
    const holder = readOwner(directory)
    const stale = isStale(directory, holder)
    if (stale) recoverLock(directory, holder)
    if (stale && takeLock(directory, owner))
      return () => {
        releaseLock(directory, owner.token)
      }
    // Checked after a recovery too: one a competing recovery keeps from finishing would otherwise
    // spin past the deadline until that recovery's guard is abandoned.
    if (performance.now() >= deadline) throw busyLock(directory, command, holder)
    // oxlint-disable-next-line eslint/no-await-in-loop -- a poll: each look follows the last
    await Bun.sleep(stale ? 1 : 10)
  }
}

/**
 * The RESOURCE_BUSY of a mutex its holder kept past the waiter's deadline.
 * @param directory - The lock.
 * @param command - The waiter's command.
 * @param holder - The lock's owner, if known.
 * @returns RESOURCE_BUSY.
 */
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
