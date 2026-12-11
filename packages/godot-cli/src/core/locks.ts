// The checkout lease's holder, and the lease as a release; claim.ts takes it.

import { existsSync } from 'node:fs'

import { readOwner } from '@benfeather-skills/engine-runtime'

import { claim } from './claim.ts'
import { ownerNotice } from './lease-owner.ts'

/**
 * The current holder of a lease, described for a message, or null when it is free.
 * @param directory - The directory.
 * @returns The current holder of a lease, described for a message, or null when it is free.
 */
export function leaseHolder(directory: string): string | null {
  return existsSync(directory) ? ownerNotice(readOwner(directory), directory).holds : null
}

/**
 * Takes the checkout lease at `directory` for `command`, waiting in line up to `waitMs` (Infinity
 * for a queued job), else RESOURCE_BUSY naming the holder. Returns its release.
 * @param directory - The directory.
 * @param command - The command.
 * @param signal - Cancels it.
 * @param waitMs - The wait ms.
 * @returns What it gives.
 */
export async function lease(
  directory: string,
  command: string,
  signal?: AbortSignal,
  waitMs = 0,
): Promise<() => void> {
  return (await claim(directory, command, signal, waitMs)).release
}
