// The memory floor's wait: an engine launch that finds the machine under its floor of available
// memory waits, bounded, for a dip to pass rather than fail on it. Admission waits before it takes
// the launch's engine slots or memory claim, so the wait holds back no one, with its job marked
// waiting and cancellable as a slot wait is.

import { totalmem } from 'node:os'

import type { Job } from './jobs.ts'
import { availableBytes, gib, gigabytes, type MemoryFloor } from './memory.ts'
import { refusalError } from './refusal.ts'

/** The machine as the floor reads it: its memory and its monotonic clock. */
export interface MemoryMachine {
  readonly available: () => number
  readonly total: () => number
  readonly now: () => number
  readonly sleep: (ms: number) => Promise<void>
}

/** This machine: availableBytes, its RAM, performance.now and Bun.sleep. */
export const thisMachine: MemoryMachine = {
  available: availableBytes,
  total: totalmem,
  now: () => performance.now(),
  sleep: (ms) => Bun.sleep(ms),
}

/** How long a job's launch waits for the floor, where its slot wait has no bound. */
const jobFloorWaitMs = 300_000
/** The shortest and the longest between two looks at the memory, whose freeing nothing tells of. */
const firstPollMs = 50
const pollMs = 1000
const sayEveryMs = 60_000

/**
 * The floor's state as a message gives it.
 * @param floor - The floor.
 * @param available - The bytes available.
 * @returns The text.
 */
const state = (floor: Readonly<MemoryFloor>, available: number): string =>
  `${gigabytes(available)} GB of memory available, under the ${floor.floorGB} GB an engine run needs to start (${floor.setting})`

/**
 * Fails LOW_MEMORY, retryable, when the machine has under the floor available now: for a check made
 * holding engine slots or a memory claim, which may not wait. A floor of 0 turns it off.
 * @param floor - The floor.
 * @param machine - The machine's memory.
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

/**
 * What a launch under the floor is refused: its start.
 * @param floor - The floor.
 * @returns The text.
 */
const floorRefused = (floor: Readonly<MemoryFloor>): string =>
  `an engine run's start under the ${floor.floorGB} GB memory floor (${floor.setting})`

/**
 * Fails MEMORY_FLOOR_UNREACHABLE when the floor is over the machine's whole memory, which no wait
 * could meet.
 * @param floor - The floor.
 * @param machine - The machine's memory.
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
 * @param slotWait - The launch's slot wait, in milliseconds.
 * @returns The floor wait, in milliseconds.
 */
export const floorWaitMs = (slotWait: number): number =>
  Number.isFinite(slotWait) ? slotWait : jobFloorWaitMs

/**
 * Waits until `machine` has the floor available, for `waiter`, its job marked waiting for it and
 * saying so when it starts and each minute after: its milliseconds waited, 0 when the floor was
 * already available.
 *
 * @throws ToolError MEMORY_FLOOR_UNREACHABLE, or LOW_MEMORY once `waiter.waitMs` passes.
 * @param floor - The floor.
 * @param waiter - The launch: its name, wait, job and where it says so.
 * @param machine - The machine's memory and clock.
 * @returns The milliseconds waited.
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
      if (waited >= waitMs) throw gaveUp(floor, { operation, available, waited })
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
      // As long again as it has waited, so a short dip costs no whole poll.
      // oxlint-disable-next-line eslint/no-await-in-loop -- a poll: each look follows the last
      await machine.sleep(Math.min(Math.max(firstPollMs, waited), pollMs, waitMs - waited))
      signal?.throwIfAborted()
    }
  } finally {
    unmark?.()
  }
}

/**
 * The LOW_MEMORY of a launch that waited its bound under the floor.
 * @param floor - The floor.
 * @param at - The launch's name, the bytes available and how long it waited.
 * @returns LOW_MEMORY.
 */
function gaveUp(
  floor: Readonly<MemoryFloor>,
  at: Readonly<{ operation: string; available: number; waited: number }>,
): ReturnType<typeof refusalError> {
  const how = `It waited ${Math.round(at.waited / 1000)} s for memory to free.`
  const instead = `Run it again once memory frees (its tool's wait input or ENGINE_RUNTIME_SLOT_WAIT=<seconds> sets how long it waits), or stop what holds the memory: ${floor.advice}`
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
