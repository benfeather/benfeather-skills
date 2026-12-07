// This machine as admission reads it: its pools folder, its memory and clock, and its card.

import type { Machine } from './admission-types.ts'
import { probeCard, type GpuCard } from './gpu-card.ts'
import { heartbeatTiming } from './heartbeat.ts'
import { keepHeld } from './keep-held.ts'
import { thisMachine } from './memory-floor.ts'
import { poolsRoot } from './slot-pool.ts'

let card: Promise<GpuCard> | undefined

/**
 * This machine: poolsRoot, availableBytes and performance.now, nvidia-smi read once a process, and a
 * started process's keeper beating at the heartbeat's rhythm.
 * @returns The machine.
 */
export function localMachine(): Machine {
  return {
    pools: poolsRoot(),
    memory: thisMachine,
    card: () => {
      card ??= probeCard()
      return card
    },
    keepHeld: (pid, records) => {
      keepHeld(pid, records, heartbeatTiming.beatMs)
    },
  }
}
