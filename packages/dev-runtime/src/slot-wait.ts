// How long a launch waits in a slot pool's queue, and what it says while it waits: who holds the
// slots when it joins the queue, again each minute and whenever the holders change, and at its
// limit a RESOURCE_BUSY naming them. A foreground run is bounded so a stuck queue fails with the
// holders' names; a job, which job start queued to wait its turn, waits however long. A job's
// launches also write what they say to its slot-wait log, which a detached job's worker, whose
// output goes nowhere, would otherwise lose.

import { appendFileSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

import { describeHolders } from './describe-holders.ts'
import type { Job } from './jobs.ts'
import { holderOf, refusalError } from './refusal.ts'
import type { SlotHolder } from './slot-holder.ts'
import type { Measure } from './slot-pool.ts'
import type { ToolError } from './tool-error.ts'
import { totalHeld } from './total-held.ts'
import type { Workspace } from './workspace.ts'

/** The variable that sets, in seconds, how long a launch and those it starts wait for slots. */
export const slotWaitVariable = 'GODOT_DEV_SLOT_WAIT'

/** How long a foreground launch waits for slots unless told otherwise; the checkout lease's wait. */
const defaultSlotWaitMs = 90_000

/** How often a launch still waiting says so again, when its holders stay the same. */
const sayEveryMs = 60_000

/**
 * A GODOT_DEV_SLOT_WAIT setting in milliseconds: its seconds, or Infinity for `Infinity`; undefined
 * when it is unset, blank or not a number of seconds, which leaves the caller's default.
 */
export function parseSlotWait(setting: string | undefined): number | undefined {
  if (setting === undefined || setting.trim() === '') return undefined
  const seconds = Number(setting)
  return seconds >= 0 ? seconds * 1000 : undefined
}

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
  const setting = parseSlotWait(env?.[slotWaitVariable] ?? process.env[slotWaitVariable])
  if (setting !== undefined) return setting
  return job ? Number.POSITIVE_INFINITY : defaultSlotWaitMs
}

/**
 * A launch in the queue as its notices name it, and when it gives up (Infinity for never), on the
 * monotonic clock (performance.now).
 */
export interface Waiter {
  readonly ws: Workspace
  readonly me: SlotHolder
  readonly wanted: string
  /** The pool's size and how it writes an amount, for naming what the holders hold. */
  readonly measure: Measure
  readonly deadline: number
  /** It runs inside an engine's memory claim, so it gave up at once rather than queue. */
  readonly inClaim: boolean
}

/** Who holds the slots, by process, operation, job and checkout: a change of these is news. */
const holderKey = (holders: readonly SlotHolder[]): string =>
  [...new Set(holders.map((h) => `${h.pid}|${h.operation}|${h.job ?? ''}|${h.checkout}`))]
    .toSorted()
    .join('\n')

const queuedNote = (ahead: readonly SlotHolder[], { amount, size }: Measure): string =>
  ahead.length > 0
    ? `, and ${ahead.length} launches queued before it want ${amount(totalHeld(ahead, size))}`
    : ''

/** Says what one queued launch waits for, when that is news. */
export type WaitReporter = (
  waiter: Waiter,
  holders: readonly SlotHolder[],
  ahead: readonly SlotHolder[],
  now: number,
) => void

/**
 * The notices of one launch in the queue: what it waits for and behind whom, with how much longer
 * it will wait, when it joins and again once a minute passes or its holders change. Each goes to
 * stderr, and to the file `log` gives (its job's slot-wait log) when there is one.
 */
export function waitReporter(log: () => string | undefined): WaitReporter {
  let last: { readonly at: number; readonly who: string } | undefined
  return (waiter, holders, ahead, now) => {
    const { me } = waiter
    const who = holderKey(holders)
    if (last !== undefined && last.who === who && now - last.at < sayEveryMs) return
    last = { at: now, who }
    const limit = Number.isFinite(waiter.deadline)
      ? `up to ${Math.ceil(Math.max(0, waiter.deadline - now) / 1000)} s more`
      : 'its turn, however long,'
    const notice = `${me.operation}: waiting ${limit} for ${waiter.wanted}, which ${describeHolders(waiter.ws, holders, waiter.measure)} hold${queuedNote(ahead, waiter.measure)}.`
    sayTo(log(), notice)
  }
}

/** Says `notice` on stderr, and in the log `file` when there is one, as wait notices are said. */
export function sayTo(file: string | undefined, notice: string): void {
  console.error(notice)
  if (file === undefined) return
  mkdirSync(dirname(file), { recursive: true })
  appendFileSync(file, `${new Date().toISOString()} ${notice}\n`)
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
  if (waited.now >= waiter.deadline) throw gaveUp(waiter, holders, ahead, waited.ms)
}

/** The RESOURCE_BUSY of a launch whose wait ran out, naming the holders and how to wait longer. */
function gaveUp(
  waiter: Waiter,
  holders: readonly SlotHolder[],
  ahead: readonly SlotHolder[],
  ms: number,
): ToolError {
  const { me } = waiter
  const why = waiter.inClaim
    ? ' It runs inside an engine run that holds engine memory, which waits for nothing, so it may not queue.'
    : ''
  const instead = `Wait for them to finish (doctor lists the pool), then run it again; or wait longer: its tool's wait input or ${slotWaitVariable}=<seconds> sets the limit, and a run started with job start waits its turn however long.`
  return refusalError(
    'RESOURCE_BUSY',
    `${me.operation} gave up after waiting ${Math.round(ms / 1000)} s for ${waiter.wanted}, which ${describeHolders(waiter.ws, holders, waiter.measure)} hold${queuedNote(ahead, waiter.measure)}.${why} ${instead}`,
    { refused: waiter.wanted, heldBy: [...holders, ...ahead].map((h) => holderOf(h)), instead },
    {
      legacy: {
        wants: me.slots,
        waitedMs: ms,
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
      retryable: true,
    },
  )
}
