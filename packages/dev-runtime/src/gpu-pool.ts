// The machine's GPU pool (gpu-lease.ts) and how many runs it admits at once: GODOT_DEV_GPU_SLOTS, else
// as many drawn runs as the card's memory holds at one run's budget, else two where the card can't
// be read.

import { spawnSync } from 'node:child_process'
import { join } from 'node:path'

import { gib, gigabytes } from './memory.ts'
import { gpuHeldVariable, poolsRoot, type Pool } from './slot-pool.ts'
import { ToolError } from './tool-error.ts'

/** The variable that sets the GPU lease's size: how many drawn runs share the card. */
export const gpuSlotsVariable = 'GODOT_DEV_GPU_SLOTS'

/**
 * The card memory one drawn run is budgeted: a pests-included scenario's drawn Godot peaked at 3.8
 * GiB (#230), and the rest is headroom for heavier scenes, a Blender EEVEE render and the desktop.
 */
export const runVramBytes = 5 * gib

/** The lease's size where the card can't be read. */
const fallbackSlots = 2

/** The lease's size and where it came from, for doctor and wait messages. */
export interface GpuSize {
  readonly size: number
  readonly source: string
}

/**
 * The first card's total memory in bytes from `nvidia-smi --query-gpu=memory.total
 * --format=csv,noheader,nounits` (MiB a line), or undefined when it gives none.
 */
export function parseCardMemory(stdout: string): number | undefined {
  const mib = Number(stdout.trim().split('\n')[0]?.trim())
  return Number.isFinite(mib) && mib > 0 ? mib * 2 ** 20 : undefined
}

/** The card's memory as nvidia-smi reads it; undefined without one, or when it fails. */
function readCardMemory(): number | undefined {
  const run = spawnSync(
    'nvidia-smi',
    ['--query-gpu=memory.total', '--format=csv,noheader,nounits'],
    { encoding: 'utf8', timeout: 5000 },
  )
  return run.status === 0 ? parseCardMemory(run.stdout) : undefined
}

let cardMemory: { readonly bytes: number | undefined } | undefined

/** The card's memory, read once a process. */
function card(): number | undefined {
  cardMemory ??= { bytes: readCardMemory() }
  return cardMemory.bytes
}

/** Memory as the lease's source names it: `16 GB`. */
const memoryText = (bytes: number): string => `${String(Math.round(gigabytes(bytes)))} GB`

/**
 * The GPU lease's size: GODOT_DEV_GPU_SLOTS (a whole number of at least 1), else the card's memory
 * over runVramBytes (at least 1), else two. `memory` reads the card (once a process by default).
 */
export function gpuSize(
  env: Readonly<Record<string, string | undefined>> = process.env,
  memory: () => number | undefined = card,
): GpuSize {
  const value = env[gpuSlotsVariable]
  if (value !== undefined && value !== '') {
    const forced = Number(value)
    if (!Number.isInteger(forced) || forced < 1)
      throw new ToolError(
        'INVALID_ARGUMENT',
        `${gpuSlotsVariable} is ${value}: set it to a whole number of drawn runs that share the card, at least 1, or unset it to size the GPU lease to the card's memory.`,
        { [gpuSlotsVariable]: value },
      )
    return { size: forced, source: gpuSlotsVariable }
  }
  const bytes = memory()
  if (bytes === undefined)
    return {
      size: fallbackSlots,
      source: `two drawn runs, as nvidia-smi can't read the card (${gpuSlotsVariable} sets it)`,
    }
  return {
    size: Math.max(1, Math.floor(bytes / runVramBytes)),
    source: `the card's ${memoryText(bytes)} at ${memoryText(runVramBytes)} a drawn run (${gpuSlotsVariable} sets it)`,
  }
}

/**
 * The machine's GPU pool, which every repository and tool shares (gpu-lease.ts), sized to the card
 * (gpuSize). Builds before #230 sized it 2 and named no size in their records. It is strictly first
 * come first served: launches judge it by different sizes, so one that backfilled by its own size
 * could take the slot an earlier waiter needs by its smaller one, and starve it.
 */
export function gpuPool(): Pool {
  const { size, source } = gpuSize()
  return {
    directory: join(poolsRoot(), 'gpu'),
    size,
    source,
    unsized: 2,
    variable: gpuHeldVariable,
    wanted: () => 'the GPU',
    amount: String,
    kind: 'gpu',
    strict: true,
  }
}
