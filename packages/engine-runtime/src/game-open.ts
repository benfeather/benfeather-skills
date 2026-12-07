// Whether the player has a game open on the card. It takes no GPU lease, as the player never waits for
// agents, so its launcher records its process instead and drawn runs make room for it.

import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { alive } from './process-identity.ts'

/**
 * Whether the process recorded in `playing` under the pools' folder still runs: its pid, then its
 * start time in clock ticks (field 22 of /proc/<pid>/stat), which tells it from a later process.
 * @param root - The pools folder.
 * @returns Whether the game still runs.
 */
export function gameOpen(root: string): boolean {
  try {
    const [pid, identity] = readFileSync(join(root, 'playing'), 'utf8').trim().split(' ')
    return Number(pid) > 0 && alive(Number(pid), identity)
  } catch {
    return false
  }
}
