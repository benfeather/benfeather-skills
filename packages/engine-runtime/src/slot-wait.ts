// How long a launch waits in a slot pool's queue, and what it says while it waits: who holds the
// slots when it joins the queue, again each minute and whenever the holders change, and at its
// limit a RESOURCE_BUSY naming them. A foreground run's wait bounds how long the queue ahead of it
// may stand still, so it keeps its place while that queue moves and a stuck queue fails with the
// holders' names; a job, which job start queued to wait its turn, waits however long. A job's
// launches also write what they say to its slot-wait log, which a detached job's worker, whose
// output goes nowhere, would otherwise lose.

import { appendFileSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

import { describeHolders } from './describe-holders.ts'
import { holderOf, refusalError } from './refusal.ts'
import type { SlotHolder } from './slot-holder.ts'
import type { Measure } from './slot-pool.ts'
import { slotWaitVariable } from './slot-wait-limit.ts'
import type { ToolError } from './tool-error.ts'
import { totalHeld } from './total-held.ts'
import type { Workspace } from './workspace.ts'

/**
 * How long a launch whose queue keeps moving waits in all, unless its wait is longer: half a
 * shell's 10-minute cap, so the run it admits has the rest.
 */
const movingQueueCapMs = 300_000

/** How often a launch still waiting says so again, when its holders stay the same. */
const sayEveryMs = 60_000

/**
 * Where a launch's wait stands, on the monotonic clock (performance.now): the queue ahead of it as
 * it last saw it, when it gives up unless that queue moves first, and when it gives up however much
 * it moves (each Infinity for never).
 */
export type WaitClock = Readonly<{ seen: string | undefined; deadline: number; cap: number }>

/**
 * The clock of a launch that starts waiting `waitMs` at `started`.
 * @param started - When the wait started.
 * @param waitMs - Its limit.
 * @returns The clock.
 */
export const startWait = (started: number, waitMs: number): WaitClock => ({
  seen: undefined,
  deadline: started + waitMs,
  cap: started + Math.max(waitMs, movingQueueCapMs),
})

/**
 * The clock after a look at the queue at `now`: when the holders or the launches queued before it
 * changed since the last look, and its deadline has not passed, the deadline restarts `waitMs` from
 * now, never past the cap.
 * @param clock - The clock.
 * @param queue - The holders and the waiters ahead.
 * @param now - The time.
 * @param waitMs - The wait's limit.
 * @returns The clock after the look.
 */
export function lookAtQueue(
  clock: WaitClock,
  queue: Readonly<{ holders: readonly SlotHolder[]; ahead: readonly SlotHolder[] }>,
  now: number,
  waitMs: number,
): WaitClock {
  const seen = [...queue.holders, ...queue.ahead]
    .map((h) => h.token)
    .toSorted()
    .join('\n')
  if (seen === clock.seen || now >= clock.deadline) return clock
  return { ...clock, seen, deadline: Math.min(clock.cap, now + waitMs) }
}

/** A launch in the queue as its notices name it, and its wait. */
export interface Waiter {
  readonly ws: Workspace
  readonly me: SlotHolder
  readonly wanted: string
  /** The pool's size and how it writes an amount, for naming what the holders hold. */
  readonly measure: Measure
  /** How long it waits without the queue ahead moving, and its clock. */
  readonly waitMs: number
  readonly clock: WaitClock
  /** It runs inside an engine's memory claim, so it gave up at once rather than queue. */
  readonly inClaim: boolean
}

/**
 * Whole seconds in `ms`, rounded up, never below 0.
 * @param ms - The milliseconds.
 * @returns The seconds.
 */
const seconds = (ms: number): number => Math.ceil(Math.max(0, ms) / 1000)

/**
 * How long a waiter says it will still wait, from `now`.
 * @param waiter - The waiter.
 * @param waiter.clock - Its clock.
 * @param now - The time.
 * @returns The text.
 */
function limitAt({ clock }: Waiter, now: number): string {
  if (!Number.isFinite(clock.deadline)) return 'its turn, however long,'
  const longer =
    clock.deadline < clock.cap
      ? `, longer while the queue moves (${seconds(clock.cap - now)} s at most),`
      : ''
  return `up to ${seconds(clock.deadline - now)} s more${longer}`
}

/** What a launch with a bounded wait is told when it joins the queue. */
const jobHint = ' A run started with job start keeps its place however long the wait.'

/**
 * Who holds the slots, by process, operation, job and checkout: a change of these is news.
 * @param holders - The holders.
 * @returns The key.
 */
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
 * it will wait, when it joins (with how a job waits, when its own wait is bounded) and again once a
 * minute passes or its holders change. Each goes to stderr, and to the file `log` gives (its job's
 * slot-wait log) when there is one.
 * @param log - Reads the launch's log path, if any.
 * @returns The reporter.
 */
export function waitReporter(log: () => string | undefined): WaitReporter {
  let last: { readonly at: number; readonly who: string } | undefined
  return (waiter, holders, ahead, now) => {
    const { me } = waiter
    const who = holderKey(holders)
    if (last !== undefined && last.who === who && now - last.at < sayEveryMs) return
    const hint = last === undefined && Number.isFinite(waiter.clock.deadline) ? jobHint : ''
    last = { at: now, who }
    const notice = `${me.operation}: waiting ${limitAt(waiter, now)} for ${waiter.wanted}, which ${describeHolders(waiter.ws, holders, waiter.measure)} hold${queuedNote(ahead, waiter.measure)}.${hint}`
    sayTo(log(), notice)
  }
}

/**
 * Says `notice` on stderr, and in the log `file` when there is one, as wait notices are said.
 * @param file - The log, or undefined for stderr.
 * @param notice - The notice.
 */
export function sayTo(file: string | undefined, notice: string): void {
  // oxlint-disable-next-line eslint/no-console -- a wait notice goes to stderr, which callers and tests read
  console.error(notice)
  if (file === undefined) return
  mkdirSync(dirname(file), { recursive: true })
  appendFileSync(file, `${new Date().toISOString()} ${notice}\n`)
}

/**
 * Fails the launch RESOURCE_BUSY, naming the holders and how to wait its turn, once its deadline
 * has passed.
 * @param waiter - The waiter.
 * @param holders - The pool's holders.
 * @param ahead - The waiters ahead of it.
 * @param waited - The time, and how long it has waited.
 */
export function giveUpIfLate(
  waiter: Waiter,
  holders: readonly SlotHolder[],
  ahead: readonly SlotHolder[],
  waited: Readonly<{ now: number; ms: number }>,
): void {
  if (waited.now >= waiter.clock.deadline) throw gaveUp(waiter, holders, ahead, waited)
}

/**
 * Why a launch's wait ran out at `now`: its whole limit, or a queue that stood still.
 * @param waiter - The waiter.
 * @param waiter.clock - Its clock.
 * @param waiter.waitMs - Its wait's limit.
 * @param waiter.inClaim - Whether it runs inside an engine's memory claim.
 * @param now - The time.
 * @returns The text.
 */
function ranOut({ clock, waitMs, inClaim }: Waiter, now: number): string {
  if (inClaim || waitMs === 0) return ''
  if (now >= clock.cap) return ', the longest it waits however the queue moves'
  return `; the queue had not moved for ${seconds(waitMs)} s`
}

/**
 * The RESOURCE_BUSY of a launch whose wait ran out, naming the holders and how to wait its turn.
 * @param waiter - The waiter.
 * @param holders - The pool's holders.
 * @param ahead - The waiters ahead of it.
 * @param waited - The time, and how long it has waited.
 * @returns RESOURCE_BUSY.
 */
function gaveUp(
  waiter: Waiter,
  holders: readonly SlotHolder[],
  ahead: readonly SlotHolder[],
  waited: Readonly<{ now: number; ms: number }>,
): ToolError {
  const { me } = waiter
  const { ms } = waited
  const why = waiter.inClaim
    ? ' It runs inside an engine run that holds engine memory, which waits for nothing, so it may not queue.'
    : ''
  const instead = `Start it with its tool's job start, then job wait: a job keeps its place in the queue however long the wait. Or run it again once they finish (doctor lists the pool); its tool's wait input or ${slotWaitVariable}=<seconds> sets how long a wait goes without the queue moving.`
  return refusalError(
    'RESOURCE_BUSY',
    `${me.operation} gave up after waiting ${Math.round(ms / 1000)} s for ${waiter.wanted}, which ${describeHolders(waiter.ws, holders, waiter.measure)} hold${queuedNote(ahead, waiter.measure)}${ranOut(waiter, waited.now)}.${why} ${instead}`,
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

/**
 * Refuses a launch that can't be granted while the lasting holders stay open (an editor on the GPU,
 * often for hours): it would wait as long, and in a strict pool stop every launch behind it. A
 * lasting launch beside another also leaves a slot for the runs that end.
 * @param waiter - The launch.
 * @param holders - The pool's holders.
 * @throws ToolError RESOURCE_BUSY, naming the lasting holders and how one is closed.
 */
export function refuseEndlessWait(waiter: Waiter, holders: readonly SlotHolder[]): void {
  const { me, measure } = waiter
  const lasting = holders.filter((each) => each.lasting === true)
  if (lasting.length === 0) return
  const left = measure.size - totalHeld(lasting, measure.size) - (me.lasting === true ? 1 : 0)
  if (me.slots <= left) return
  const instead =
    "Once its work is done, close it with godot-cli editor stop in the editor's own checkout, then run this again."
  throw refusalError(
    'RESOURCE_BUSY',
    `${me.operation} can't have ${waiter.wanted}: ${describeHolders(waiter.ws, lasting, measure)} stays held until that editor is closed, so a wait for it has no end. ${instead}`,
    { refused: waiter.wanted, heldBy: lasting.map((each) => holderOf(each)), instead },
    { retryable: true },
  )
}
