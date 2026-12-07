// A machine for tests of admission: pools in a folder of the test's own, memory that reads given
// figures one a sleep on a clock that moves only as it sleeps, and a card of given memory.

import type { Machine } from './admission-types.ts'
import { keepHeld } from './keep-held.ts'
import { gib } from './memory.ts'

/** What a fake machine reads: GB available a sleep (the last held), its RAM, its card. */
export type FakeMachineOptions = Readonly<{
  pools: string
  availableGB?: readonly number[]
  totalGB?: number
  cardGB?: number
  /** Called on each sleep, after the clock moves. */
  onSleep?: () => void
  /** How often a started process's keeper beats its records: 20 ms unless given. */
  beatMs?: number
}>

/**
 * A machine whose pools are `options.pools`, with 32 GB of RAM, all but 1 GB available, a 16 GB
 * card, and a started process's real keeper, beating fast enough for a test to see it.
 * @param options - The pools folder, and any of the machine's parts to replace.
 * @returns The machine.
 */
export function fakeMachine(options: FakeMachineOptions): Machine {
  const readings = options.availableGB ?? [31]
  let now = 0
  let sleeps = 0
  return {
    pools: options.pools,
    memory: {
      available: () => (readings[Math.min(sleeps, readings.length - 1)] ?? 0) * gib,
      total: () => (options.totalGB ?? 32) * gib,
      now: () => now,
      sleep: (ms) => {
        now += ms
        sleeps += 1
        options.onSleep?.()
        return Promise.resolve()
      },
    },
    card: () => Promise.resolve({ memoryBytes: (options.cardGB ?? 16) * gib }),
    keepHeld: (pid, records) => {
      keepHeld(pid, records, options.beatMs ?? 20)
    },
  }
}
