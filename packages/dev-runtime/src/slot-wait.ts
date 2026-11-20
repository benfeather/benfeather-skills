// How long a launch waits in a slot pool's queue, and what it says while it waits: who holds the
// slots when it joins the queue, again each minute and whenever the holders change, and at its
// limit a RESOURCE_BUSY naming them. A foreground run is bounded so a stuck queue fails with the
// holders' names; a job, which job start queued to wait its turn, waits however long.

import type { Job } from './jobs.ts'
import { describeHolders, sum, type SlotHolder } from './slot-pool.ts'
import { ToolError } from './tool-error.ts'
import type { Workspace } from './workspace.ts'

/** The variable that sets, in seconds, how long a launch and those it starts wait for slots. */
export const slotWaitVariable = 'GODOT_DEV_SLOT_WAIT'

/** How long a foreground launch waits for slots unless told otherwise; the checkout lease's wait. */
const defaultSlotWaitMs = 90_000

/** How often a launch still waiting says so again, when its holders stay the same. */
const sayEveryMs = 60_000

/**
 * How long a launch waits for slots: `waitMs` when the caller gives it, else GODOT_DEV_SLOT_WAIT
 * (seconds; Infinity waits however long), else however long inside a job and 90 s outside one.
 */
export function slotWaitMs(
  waitMs: number | undefined,
  env: Readonly<Record<string, string | undefined>> | undefined,
  job: Job | undefined,
): number {
  if (waitMs !== undefined) return waitMs
  const setting = env?.[slotWaitVariable] ?? process.env[slotWaitVariable] ?? ''
  const seconds = setting.trim() === '' ? Number.NaN : Number(setting)
  if (seconds >= 0) return seconds * 1000
  return job ? Number.POSITIVE_INFINITY : defaultSlotWaitMs
}

/** A launch in the queue as its notices name it, and when it gives up (Infinity for never). */
export interface Waiter {
  readonly ws: Workspace
  readonly me: SlotHolder
  readonly wanted: string
  readonly deadline: number
}

/** Who holds the slots, by process, operation, job and checkout: a change of these is news. */
const holderKey = (holders: readonly SlotHolder[]): string =>
  [...new Set(holders.map((h) => `${h.pid}|${h.operation}|${h.job ?? ''}|${h.checkout}`))]
    .toSorted()
    .join('\n')

const queuedNote = (ahead: readonly SlotHolder[]): string =>
  ahead.length > 0 ? `, and ${ahead.length} launches queued before it want ${sum(ahead)}` : ''

/**
 * What this process last said each operation waits behind, and when: a gate's many launches each
 * queue, so one notice speaks for all of an operation's launches until a minute passes or the
 * holders change.
 */
const lastSaid = new Map<string, { readonly at: number; readonly who: string }>()

/**
 * Says what the launch waits for and behind whom, with how much longer it will wait, when this
 * operation has not said so in the last minute or its holders have changed since.
 */
export function sayWaiting(
  waiter: Waiter,
  holders: readonly SlotHolder[],
  ahead: readonly SlotHolder[],
  now: number,
): void {
  const { me } = waiter
  const who = holderKey(holders)
  const last = lastSaid.get(me.operation)
  if (last !== undefined && last.who === who && now - last.at < sayEveryMs) return
  lastSaid.set(me.operation, { at: now, who })
  const limit = Number.isFinite(waiter.deadline)
    ? `up to ${Math.ceil(Math.max(0, waiter.deadline - now) / 1000)} s more`
    : 'its turn, however long,'
  console.error(
    `${me.operation}: waiting ${limit} for ${waiter.wanted}, which ${describeHolders(waiter.ws, holders)} hold${queuedNote(ahead)}.`,
  )
}

/**
 * Fails the launch RESOURCE_BUSY, naming the holders and how to wait longer, once its deadline has
 * passed.
 */
export function giveUpIfLate(
  waiter: Waiter,
  holders: readonly SlotHolder[],
  ahead: readonly SlotHolder[],
  waited: Readonly<{ now: number; ms: number }>,
): void {
  if (waited.now < waiter.deadline) return
  const { me } = waiter
  throw new ToolError(
    'RESOURCE_BUSY',
    `${me.operation} gave up after waiting ${Math.round(waited.ms / 1000)} s for ${waiter.wanted}, which ${describeHolders(waiter.ws, holders)} hold${queuedNote(ahead)}. Wait for them to finish (doctor lists the pool), then run it again; or wait longer: godot-dev's wait input or ${slotWaitVariable}=<seconds> sets the limit, and a run started with job start waits its turn however long.`,
    {
      wants: me.slots,
      waitedMs: waited.ms,
      holders: holders.map(({ pid, operation, checkout, job, since, slots }) => ({
        pid,
        operation,
        checkout,
        job,
        since,
        slots,
      })),
      queued: ahead.length,
    },
    true,
  )
}
