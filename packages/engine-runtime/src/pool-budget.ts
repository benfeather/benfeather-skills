// The one budget every launch of a pool judges it by (Pool.budget, the memory pool's), settled
// under the pool's lock so a launch's size, its cap and the conflict check see the same records.

import { describeHolders } from './describe-holders.ts'
import { holderOf, refusalError } from './refusal.ts'
import type { SlotHolder } from './slot-holder.ts'
import type { Measure } from './slot-pool.ts'
import type { Workspace } from './workspace.ts'

/** A budget as a record carries it: its size, where that came from, and whether admission is off. */
export type Budget = NonNullable<SlotHolder['budget']>

/** A launch's own budget, and whether it set it itself (an override) or would adopt the pool's. */
export type OwnBudget = Budget & { readonly forced: boolean }

const differs = (a: Budget, b: Budget): boolean =>
  a.size !== b.size || (a.off === true) !== (b.off === true)

/**
 * The budget a launch admits by, read under the pool's lock: the one it joined the queue by while
 * it waits; else, when it sets none of its own, its live holders' and waiters'; else its own, which
 * fails BUDGET_CONFLICT (retryable) when theirs differs, so every run at once shares one budget.
 * @param entry - The launch: its pool's measure, checkout, own budget and whether it waits.
 * @param me - The launch's record.
 * @param others - The pool's other live records.
 * @returns The budget.
 */
export function settleBudget(
  entry: Readonly<Measure & { ws: Workspace; own: OwnBudget; waiting: boolean }>,
  me: SlotHolder,
  others: readonly SlotHolder[],
): Budget {
  const { own } = entry
  if (entry.waiting && me.budget !== undefined) return me.budget
  const mine: Budget = { size: own.size, source: own.source, ...(own.off ? { off: true } : {}) }
  const live = others.find((r) => r.budget !== undefined)?.budget
  if (live !== undefined && !own.forced) return live
  const differ = others.filter((r) => r.budget !== undefined && differs(r.budget, mine))
  const theirs = differ[0]?.budget
  if (theirs === undefined) return mine
  const instead = 'Set the same size, or run it again once they end.'
  throw refusalError(
    'BUDGET_CONFLICT',
    `${me.operation} judges the pool by ${entry.amount(mine.size)} (${mine.source}), but ${describeHolders(entry.ws, differ, entry)} judge it by ${entry.amount(theirs.size)} (${theirs.source}): every run at once must share one budget. ${instead}`,
    {
      refused: `engine memory judged by ${entry.amount(mine.size)} (${mine.source})`,
      heldBy: differ.map((h) => holderOf(h)),
      instead,
    },
    { legacy: { size: mine.size, source: mine.source, active: theirs }, retryable: true },
  )
}
