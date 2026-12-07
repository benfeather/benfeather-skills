// Whether the player has a game open on the card. It takes no GPU lease, as the player never waits for
// agents, so its launcher records its process instead and drawn runs make room for it.

import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { z } from 'zod'

import { alive } from './process-identity.ts'
import { assertProtocol } from './protocol.ts'

/**
 * The open game's record, `playing` in the pools' folder: its launcher's pid and start time in clock
 * ticks (field 22 of /proc/<pid>/stat), which tells it from a later process, in this protocol.
 */
const gameSchema = z.object({ pid: z.number().int().positive(), identity: z.string() })

/**
 * Whether the process the open game's record names still runs. One of another protocol fails
 * PROTOCOL_MISMATCH (assertProtocol).
 * @param root - The pools folder.
 * @returns Whether the game still runs.
 */
export function gameOpen(root: string): boolean {
  const path = join(root, 'playing')
  let raw: unknown
  try {
    raw = JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    // No game open, or its launcher is writing the record.
    return false
  }
  assertProtocol(path, raw)
  const game = gameSchema.safeParse(raw)
  return game.success && alive(game.data.pid, game.data.identity)
}
