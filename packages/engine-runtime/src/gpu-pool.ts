// The machine's GPU pool and how many runs it admits at once: GODOT_DEV_GPU_SLOTS, else
// as many drawn runs as the card's memory holds at one run's budget beside the desktop, else two
// where the card can't be read. While the player has a game open, they draw one at a time.

import { join } from 'node:path'

import { gameOpen } from './game-open.ts'
import { probeCardSync, type GpuCard } from './gpu-card.ts'
import { gib, gigabytes } from './memory.ts'
import { ownEnv } from './own-env.ts'
import { refusalError } from './refusal.ts'
import { poolsRoot, type Pool } from './slot-pool.ts'

/** The variable that sets the GPU lease's size: how many drawn runs share the card. */
export const gpuSlotsVariable = 'GODOT_DEV_GPU_SLOTS'

/**
 * The card memory one drawn run is budgeted: the pests-included Hotel's drawn Godot peaked at 5.0
 * GiB in an agent's 1800x1013 window (#434).
 */
export const runVramBytes = 5 * gib

/** The card memory drawn runs leave free for the desktop and the driver, which took 2.3 GiB (#434). */
export const reserveVramBytes = 3 * gib

/** The lease's size where the card can't be read. */
const fallbackSlots = 2

/** The lease's size and where it came from, for doctor and wait messages. */
export type GpuSize = Readonly<{ size: number; source: string }>

let localCard: GpuCard | undefined

/**
 * The machine's GPU probe, shared by pool sizing and startup diagnostics.
 * @returns The card, probed once a process.
 */
function localGpuCard(): GpuCard {
  localCard ??= probeCardSync()
  return localCard
}

/**
 * An actionable NVIDIA mismatch message, where the local probe reported one.
 * @returns The message, or undefined.
 */
export function gpuDriverProblem(): string | undefined {
  const mismatch = localGpuCard().driverMismatch
  return mismatch === undefined
    ? undefined
    : `${mismatch.trim()}. Reboot to load the matching NVIDIA driver.`
}

/**
 * Memory as the lease's source names it: `16 GB`.
 * @param bytes - The memory.
 * @returns The text.
 */
const memoryText = (bytes: number): string => `${String(Math.round(gigabytes(bytes)))} GB`

/**
 * The GPU lease's size: GODOT_DEV_GPU_SLOTS (a whole number of at least 1), else the card's memory
 * past reserveVramBytes over runVramBytes, and at least 1; two where the card can't be read.
 * `memory` reads the card (once a process by default).
 * @param env - The environment that may set GODOT_DEV_GPU_SLOTS.
 * @param memory - Reads the card's memory in bytes.
 * @returns The size and its source.
 */
export function gpuSize(
  env: Readonly<Record<string, string | undefined>> = ownEnv(),
  memory: () => number | undefined = () => localGpuCard().memoryBytes,
): GpuSize {
  const value = env[gpuSlotsVariable]
  if (value !== undefined && value !== '') {
    const forced = Number(value)
    if (!Number.isInteger(forced) || forced < 1) {
      const instead = `Set ${gpuSlotsVariable} to a whole number of drawn runs that share the card, at least 1, or unset it to size the GPU lease to the card's memory.`
      throw refusalError(
        'INVALID_ARGUMENT',
        `${gpuSlotsVariable} is ${value}, which is no size of the GPU lease. ${instead}`,
        { refused: `the GPU lease's size ${gpuSlotsVariable}=${value}`, heldBy: [], instead },
        { legacy: { [gpuSlotsVariable]: value } },
      )
    }
    return { size: forced, source: gpuSlotsVariable }
  }
  const bytes = memory()
  if (bytes === undefined)
    return {
      size: fallbackSlots,
      source: `two drawn runs, as nvidia-smi can't read the card (${gpuSlotsVariable} sets it)`,
    }
  return {
    size: Math.max(1, Math.floor((bytes - reserveVramBytes) / runVramBytes)),
    source: `the card's ${memoryText(bytes)}, less ${memoryText(reserveVramBytes)} for the desktop, at ${memoryText(runVramBytes)} a drawn run, at least one (${gpuSlotsVariable} sets it)`,
  }
}

/**
 * The size a timed run takes the whole lease at: its own, or two for a lease of one, so a build
 * before #230, which judges the lease by two and ignores a record's `of`, reads the grant as the
 * whole lease and admits no picture beside it.
 * @param sized - The lease's size.
 * @returns The size the timed run takes.
 */
export const timedSize = (sized: GpuSize): GpuSize =>
  sized.size >= 2 ? sized : { ...sized, size: 2 }

/**
 * The machine's GPU pool, which every repository and tool shares (admission-gpu.ts takes it), sized
 * to the card (gpuSize). Builds before #230 sized it 2 and named no size in their records. It is
 * strictly first come first served: launches judge it by different sizes, so one that backfilled by
 * its own size could take the slot an earlier waiter needs by its smaller one, and starve it. While
 * a game is open (gameOpen) it admits one run at a time, at any size.
 * @param sized - The lease's size.
 * @param root - The pools folder.
 * @returns The pool.
 */
export function gpuPool(sized: GpuSize = gpuSize(), root: string = poolsRoot()): Pool {
  const { size, source } = sized
  return {
    directory: join(root, 'gpu'),
    size,
    source,
    unsized: 2,
    wanted: () =>
      gameOpen(root) ? 'the GPU (one drawn run at a time while a game is open)' : 'the GPU',
    amount: String,
    kind: 'gpu',
    strict: true,
    single: () => gameOpen(root),
  }
}
