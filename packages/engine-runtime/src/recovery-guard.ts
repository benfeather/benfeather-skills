// The short mutex a lock's recovery runs under, so two waiters never remove the same take. Its
// token names the recovery that holds it, so only that recovery gives it up.

import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { errorCode } from './error-code.ts'

/** How long a guard, or a lock with no owner yet, stands before it reads abandoned. */
export const abandonedMs = 5000

/** A recovery holding its guard: whether it still does, and its release. */
export type Recovery = Readonly<{ owns: () => boolean; leave: () => void }>

/**
 * Whether the guard has stood abandonedMs, so the recovery holding it died or stalled.
 * @param guard - The guard's folder.
 * @returns Whether it is abandoned.
 */
function abandoned(guard: string): boolean {
  try {
    return Date.now() - statSync(guard).mtimeMs > abandonedMs
  } catch {
    return false
  }
}

function tokenOf(guard: string): string | undefined {
  try {
    return readFileSync(join(guard, 'token'), 'utf8')
  } catch {
    return undefined
  }
}

/**
 * Takes the recovery guard `guard`, held for moments; undefined when another recovery holds it. One
 * abandoned by a recovery that died or stalled is cleared for the next look, and the release of a
 * recovery whose guard was cleared leaves the guard another took since.
 * @param guard - The guard's folder.
 * @returns The recovery, or undefined.
 */
export function enterRecovery(guard: string): Recovery | undefined {
  try {
    mkdirSync(guard)
  } catch (error) {
    if (errorCode(error) !== 'EEXIST') throw error
    if (abandoned(guard)) rmSync(guard, { recursive: true, force: true })
    return undefined
  }
  const token = randomUUID()
  try {
    // Exclusive: a recovery that stalled after its mkdir, while its guard was cleared and taken
    // again, finds the new holder's token and backs off rather than overwrite it.
    writeFileSync(join(guard, 'token'), token, { flag: 'wx' })
  } catch {
    // Cleared or taken again already, or unwritable: no recovery runs under it.
    return undefined
  }
  const owns = () => tokenOf(guard) === token
  return {
    owns,
    // Not atomic: a guard cleared and taken again between the check and the removal is removed
    // too. That window is microseconds, where the token closes the seconds-long one.
    leave: () => {
      if (owns()) rmSync(guard, { recursive: true, force: true })
    },
  }
}
