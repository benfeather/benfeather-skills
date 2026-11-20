// The short mutex a lock's recovery runs under, so two waiters never remove the same take. Its
// token names the recovery that holds it, so only that recovery gives it up.

import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/** Whether the guard has stood for 5 s, so the recovery holding it died or stalled. */
function abandoned(guard: string): boolean {
  try {
    return Date.now() - statSync(guard).mtimeMs > 5000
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
 * Takes the recovery guard `guard`, held for moments, returning its release; undefined when another
 * recovery holds it. One abandoned by a recovery that died or stalled is cleared for the next look,
 * and the release of a recovery whose guard was cleared leaves the guard another took since.
 */
export function enterRecovery(guard: string): (() => void) | undefined {
  try {
    mkdirSync(guard)
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) throw error
    if (abandoned(guard)) rmSync(guard, { recursive: true, force: true })
    return undefined
  }
  const token = randomUUID()
  try {
    writeFileSync(join(guard, 'token'), token)
  } catch {
    // Cleared already by a waiter that judged it abandoned, or unwritable: no recovery runs under it.
    return undefined
  }
  return () => {
    if (tokenOf(guard) === token) rmSync(guard, { recursive: true, force: true })
  }
}
