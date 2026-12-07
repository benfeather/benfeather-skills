// Who holds a lock directory: the owner record each take writes, and reading it back.

import { randomUUID } from 'node:crypto'
import { join } from 'node:path'

import { readJson } from './json-file.ts'
import { processRecord } from './process-record.ts'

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

/**
 * This process as the owner of a new take, for `command`.
 * @param command - The taker's command.
 * @returns The owner.
 */
export function newOwner(command: string): LockOwner {
  return {
    ...processRecord(process.pid),
    token: randomUUID(),
    command,
    startedAt: new Date().toISOString(),
  }
}

/**
 * The owner recorded in `file` of a lock directory, or undefined while it is being written.
 * @param directory - The lock.
 * @param file - The owner's file in it.
 * @returns The owner, or undefined.
 */
export function readOwner(directory: string, file = 'owner.json'): LockOwner | undefined {
  try {
    return readJson<LockOwner>(join(directory, file))
  } catch {
    // The writer may still be creating owner.json.
    return undefined
  }
}
