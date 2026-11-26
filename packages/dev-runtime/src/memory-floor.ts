// The memory floor's wait: an engine launch that finds the machine under its floor of available
// memory waits, bounded, for a dip to pass rather than fail on it. It waits before the launch takes
// its engine slots or memory claim, so the wait holds back no one, with its job marked waiting and
// cancellable as a slot wait is. A launch inside an engine's memory claim may wait for nothing.

import { totalmem } from 'node:os'

import { jobVariable, runningJob, type Job } from './jobs.ts'
import { availableBytes, gib, gigabytes, type MemoryFloor } from './memory.ts'
import { refusalError } from './refusal.ts'
import { inMemoryClaim } from './slot-holder.ts'
import { slotWaitMs } from './slot-wait.ts'
import { sayNote, stopSignal, type SlotOptions } from './slots.ts'

/** The machine as the floor reads it: its memory and its monotonic clock. */
export interface MemoryMachine {
  readonly available: () => number
  readonly total: () => number
  readonly now: () => number
  readonly sleep: (ms: number) => Promise<void>
}

/** This machine: MemAvailable, its RAM, performance.now and Bun.sleep. */
export const thisMachine: MemoryMachine = {
  available: availableBytes,
  total: totalmem,
  now: () => performance.now(),
  sleep: (ms) => Bun.sleep(ms),
}

/** How long a job's launch waits for the floor, where its slot wait has no bound. */
const jobFloorWaitMs = 300_000
const pollMs = 1000
const sayEveryMs = 60_000

/** What an engine launch waits for the floor with: the slot wait's options and the machine. */
export type FloorWaitOptions = Omit<SlotOptions, 'pool'> & {
  readonly machine?: MemoryMachine | undefined
}

/** The floor's state as a message gives it. */
const state = (floor: Readonly<MemoryFloor>, available: number): string =>
  `${gigabytes(available)} GB of memory available, under the ${floor.floorGB} GB an engine run needs to start (${floor.setting})`

/**
 * Fails LOW_MEMORY, retryable, when the machine has under the floor available now: for a check made
 * holding engine slots or a memory claim, which may not wait. A floor of 0 turns it off.
 */
export function assertMemoryRoom(
  floor: Readonly<MemoryFloor>,
  machine: MemoryMachine = thisMachine,
): void {
  const available = machine.available()
  if (available >= floor.floorGB * gib) return
  const instead = `Wait for other runs to finish, or stop what holds the memory: ${floor.advice}`
  throw refusalError(
    'LOW_MEMORY',
    `${state(floor, available)}. ${instead}`,
    { refused: floorRefused(floor), heldBy: [], instead },
    {
      legacy: { availableGB: gigabytes(available), floorGB: floor.floorGB },
      retryable: true,
    },
  )
}

/** What a launch under the floor is refused: its start. */
const floorRefused = (floor: Readonly<MemoryFloor>): string =>
  `an engine run's start under the ${floor.floorGB} GB memory floor (${floor.setting})`

/**
 * Fails MEMORY_FLOOR_UNREACHABLE when the floor is over the machine's whole memory, which no wait
 * could meet.
 */
export function assertFloorReachable(
  floor: Readonly<MemoryFloor>,
  machine: MemoryMachine = thisMachine,
): void {
  if (floor.floorGB * gib <= machine.total()) return
  const instead = `Lower ${floor.setting} to at most the machine's ${gigabytes(machine.total())} GB.`
  throw refusalError(
    'MEMORY_FLOOR_UNREACHABLE',
    `The memory floor of ${floor.floorGB} GB (${floor.setting}) is over the machine's whole ${gigabytes(machine.total())} GB, so no engine run could start. ${instead}`,
    { refused: floorRefused(floor), heldBy: [], instead },
    {
      legacy: {
        floorGB: floor.floorGB,
        totalGB: gigabytes(machine.total()),
        setting: floor.setting,
      },
    },
  )
}

/**
 * Waits until the machine has the floor available, its job marked waiting for it and saying so when
 * it starts and each minute after. It waits as long as a slot wait (`options.waitMs`,
 * GODOT_DEV_SLOT_WAIT, 90 s outside a job), or 5 minutes where that has no bound (a job); not at
 * all inside an engine's memory claim (GODOT_DEV_MEMORY_HELD). Returns the milliseconds it waited:
 * 0 when the floor was already available.
 *
 * @throws ToolError MEMORY_FLOOR_UNREACHABLE at once for a floor over the machine's memory;
 *   LOW_MEMORY, retryable, once the wait's bound passes under the floor, or at once inside a memory
 *   claim; and the reason of the caller's signal or the job's cancellation.
 */
export function awaitMemoryFloor(
  floor: Readonly<MemoryFloor>,
  options: Readonly<FloorWaitOptions>,
): Promise<number> {
  return waitOutFloor(floor, floorWaiter(options), options.machine ?? thisMachine)
}

/**
 * A launch that waits for the floor: its job, its name, how long it may wait, what stops it and
 * where it says so.
 */
export type FloorWaiter = Readonly<{
  job: Job | undefined
  operation: string
  waitMs: number
  signal: AbortSignal | undefined
  say: (notice: string) => void
}>

/**
 * How long a launch waits for the floor, given its slot wait: that, or 5 minutes where it has no
 * bound.
 */
export const floorWaitMs = (slotWait: number): number =>
  Number.isFinite(slotWait) ? slotWait : jobFloorWaitMs

/**
 * Waits as awaitMemoryFloor does, for `waiter` on `machine`: its milliseconds waited, 0 when the
 * floor was already available.
 *
 * @throws ToolError MEMORY_FLOOR_UNREACHABLE, or LOW_MEMORY once `waiter.waitMs` passes.
 */
export async function waitOutFloor(
  floor: Readonly<MemoryFloor>,
  waiter: FloorWaiter,
  machine: MemoryMachine,
): Promise<number> {
  assertFloorReachable(floor, machine)
  const { job, operation, waitMs, signal } = waiter
  const started = machine.now()
  let said = Number.NEGATIVE_INFINITY
  let unmark: (() => void) | undefined
  let slept = false
  try {
    for (;;) {
      const available = machine.available()
      const waited = machine.now() - started
      if (available >= floor.floorGB * gib) return slept ? waited : 0
      if (waited >= waitMs) throw gaveUp(floor, { operation, available, waited, waitMs })
      // Each poll, so the job's wait names the machine's own figure (describeWait).
      const unmarkNow = job?.waitForFloor({
        floorGB: floor.floorGB,
        setting: floor.setting,
        availableGB: gigabytes(available),
      })
      unmark ??= unmarkNow
      if (waited - said >= sayEveryMs) {
        said = waited
        const left = Math.ceil((waitMs - waited) / 1000)
        waiter.say(`${operation}: waiting up to ${left} s more: ${state(floor, available)}.`)
      }
      signal?.throwIfAborted()
      slept = true
      await machine.sleep(Math.min(pollMs, waitMs - waited))
      signal?.throwIfAborted()
    }
  } finally {
    unmark?.()
  }
}

/** The launch that waits for the floor, as `options` and its environment give it. */
function floorWaiter(options: Readonly<FloorWaitOptions>): FloorWaiter {
  const jobDirectory = options.env?.[jobVariable]
  const job = runningJob(jobDirectory)
  return {
    job,
    operation: job?.record.operation ?? options.operation ?? 'engine',
    waitMs: inMemoryClaim(options.env)
      ? 0
      : floorWaitMs(slotWaitMs(options.waitMs, options.env, job)),
    signal: stopSignal(options, jobDirectory),
    say: (notice) => {
      sayNote(options.env, notice)
    },
  }
}

/** The LOW_MEMORY of a launch that waited its bound, or may not wait, under the floor. */
function gaveUp(
  floor: Readonly<MemoryFloor>,
  at: Readonly<{ operation: string; available: number; waited: number; waitMs: number }>,
): ReturnType<typeof refusalError> {
  const how =
    at.waitMs === 0
      ? 'It runs inside an engine run that holds engine memory, which waits for nothing.'
      : `It waited ${Math.round(at.waited / 1000)} s for memory to free.`
  const instead = `Run it again once memory frees (godot-dev's wait input or GODOT_DEV_SLOT_WAIT=<seconds> sets how long it waits), or stop what holds the memory: ${floor.advice}`
  return refusalError(
    'LOW_MEMORY',
    `${at.operation}: ${state(floor, at.available)}. ${how} ${instead}`,
    { refused: floorRefused(floor), heldBy: [], instead },
    {
      legacy: { availableGB: gigabytes(at.available), floorGB: floor.floorGB, waitedMs: at.waited },
      retryable: true,
    },
  )
}
