// This machine as admission reads it: its pools folder, its memory and clock, and its card.

import type { Machine } from './admission-types.ts'
import { probeCard, type GpuCard } from './gpu-card.ts'
import { thisMachine } from './memory-floor.ts'
import { poolsRoot } from './slot-pool.ts'

let card: Promise<GpuCard> | undefined

/** This machine: poolsRoot, MemAvailable and performance.now, and nvidia-smi read once a process. */
export function localMachine(): Machine {
  return {
    pools: poolsRoot(),
    memory: thisMachine,
    card: () => {
      card ??= probeCard()
      return card
    },
  }
}
