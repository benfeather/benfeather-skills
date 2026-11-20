// The checkout lease's holder and its handover to a child; claim.ts takes it.

import { existsSync } from 'node:fs'

import { readOwner } from 'dev-runtime'

import { claim } from './claim.ts'
import { ownerNotice } from './lease-owner.ts'

/** The current holder of a lease, described for a message, or null when it is free. */
export function leaseHolder(directory: string): string | null {
  return existsSync(directory) ? ownerNotice(readOwner(directory), directory).holds : null
}

/**
 * The environment that hands this process's lease on `directory` to a child it runs, so the child's
 * own claim of it (a merge's fresh `editor refresh`) passes rather than waits on its parent.
 */
export function leaseHandover(directory: string): Record<string, string> {
  const owner = readOwner(directory)
  return owner?.pid === process.pid ? { GODOT_DEV_LEASE_HELD: owner.token } : {}
}

/**
 * Takes the checkout lease at `directory` for `command`, waiting in line up to `waitMs` (Infinity
 * for a queued job), else RESOURCE_BUSY naming the holder. Returns its release.
 */
export async function lease(
  directory: string,
  command: string,
  signal?: AbortSignal,
  waitMs = 0,
): Promise<() => void> {
  return (await claim(directory, command, signal, waitMs)).release
}
