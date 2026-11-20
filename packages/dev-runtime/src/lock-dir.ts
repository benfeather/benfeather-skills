// Locks as directories: taking one is an atomic mkdir, its owner.json names the holder, and a lock
// whose holder died is taken over. The slot pool's admission lock (mutex) is one; godot-dev's
// checkout lease is built on the same primitives.

import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'

import { atomicJson } from './json-file.ts'
import { alive, processIdentity } from './process-identity.ts'
import { ToolError } from './tool-error.ts'

/** Who holds a lock: its process, a token for this take, its command and when it took it. */
export interface LockOwner {
  readonly pid: number
  readonly identity: string
  readonly token: string
  readonly command: string
  readonly startedAt: string
}

/** This process as the owner of a new take, for `command`. */
export function newOwner(command: string): LockOwner {
  return {
    pid: process.pid,
    identity: processIdentity(process.pid),
    token: randomUUID(),
    command,
    startedAt: new Date().toISOString(),
  }
}

/** Gives the lock up, only while the take `token` still holds it. */
export function releaseLock(directory: string, token: string): void {
  try {
    const current = JSON.parse(readFileSync(join(directory, 'owner.json'), 'utf8')) as LockOwner
    if (current.token === token) rmSync(directory, { recursive: true, force: true })
  } catch {
    /* Already recovered or released. */
  }
}

/** Removes a dead holder's lock; an atomic rename elects one recovering caller. */
export function recoverLock(directory: string): void {
  // Never remove a successor's live lock.
  const tombstone = `${directory}.stale-${randomUUID()}`
  try {
    renameSync(directory, tombstone)
    rmSync(tombstone, { recursive: true, force: true })
  } catch {
    /* Another caller recovered it. */
  }
}

/**
 * Whether a lock has had no owner.json for 5 s, so its taker died writing it. A lock its holder
 * releases while this looks (as the slot pool's is, many times a second) is gone, not abandoned:
 * the next take has it.
 */
export function isAbandoned(directory: string): boolean {
  try {
    return Date.now() - statSync(directory).mtimeMs > 5000
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
    throw error
  }
}

/** Whether a lock's holder is gone: dead, or never wrote its owner.json. */
export function isStale(directory: string, current: LockOwner | undefined): boolean {
  return current === undefined ? isAbandoned(directory) : !alive(current.pid, current.identity)
}

/** Takes the lock for `owner` when it is free; false when another holds it. */
export function takeLock(directory: string, owner: LockOwner): boolean {
  try {
    mkdirSync(directory)
    atomicJson(join(directory, 'owner.json'), owner)
    return true
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    return false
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
  mkdirSync(join(directory, '..'), { recursive: true })
  const owner = newOwner(command)
  for (;;) {
    signal?.throwIfAborted()
    if (takeLock(directory, owner))
      return () => {
        releaseLock(directory, owner.token)
      }
    const holder = readOwner(directory)
    if (isStale(directory, holder)) recoverLock(directory)
    else if (performance.now() >= deadline) throw busyLock(directory, command, holder)
    else await Bun.sleep(10)
  }
}

/** The RESOURCE_BUSY of a mutex its holder kept past the waiter's deadline. */
function busyLock(directory: string, command: string, holder: LockOwner | undefined): ToolError {
  const by = holder ? `${holder.command} (pid ${String(holder.pid)})` : 'a process starting'
  return new ToolError(
    'RESOURCE_BUSY',
    `${command} gave up at its deadline waiting for ${directory}, which ${by} holds; run it again.`,
    { lock: directory, holder: holder ?? null },
    { retryable: true },
  )
}
