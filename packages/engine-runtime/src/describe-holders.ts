// Who holds a pool, as messages name them: one entry a process and job.

import { relative } from 'node:path'

import { holds } from './holds.ts'
import { mainCheckout } from './main-checkout.ts'
import type { SlotHolder } from './slot-holder.ts'
import type { Measure } from './slot-pool.ts'
import type { Workspace } from './workspace.ts'

/** One process and job's grants of a pool, as describeHolders gathers them. */
type HolderGroup = Readonly<{
  slots: number
  limit: number | undefined
  since: string
  label: (since: string) => string
}>

/**
 * `group` with `holder`'s grant added: its amount and limit summed, the earlier since kept.
 * @param group - The group so far, if any.
 * @param holder - The holder to add.
 * @param measure - The pool's size and how it writes an amount.
 * @param label - The group's label.
 * @returns The group with the holder in it.
 */
function joinGroup(
  group: HolderGroup | undefined,
  holder: SlotHolder,
  measure: Measure,
  label: HolderGroup['label'],
): HolderGroup {
  const base = group ?? { slots: 0, limit: undefined, since: holder.since, label }
  return {
    slots: base.slots + holds(holder, measure.size),
    limit: holder.limit === undefined ? base.limit : (base.limit ?? 0) + holder.limit,
    since: base.since < holder.since ? base.since : holder.since,
    label,
  }
}

/**
 * A group as describeHolders writes it: `<label>: 9 GB (limit 24 GB)`.
 * @param g - The group.
 * @param measure - The pool's size and how it writes an amount.
 * @returns The text.
 */
const groupText = (g: HolderGroup, measure: Measure): string =>
  `${g.label(g.since)}: ${measure.amount(g.slots)}${g.limit === undefined ? '' : ` (limit ${measure.amount(g.limit)})`}`

/**
 * Who holds the pool, one entry a process and job, since its first grant: `verify (job ID, pid 42,
 * since T) in the main checkout: 4`, or `: 6 GB (limit 8 GB)` of memory.
 * @param ws - The checkout, against which holders' checkouts are named.
 * @param holders - The pool's holders.
 * @param measure - The pool's size and how it writes an amount.
 * @returns The description.
 */
export function describeHolders(
  ws: Workspace,
  holders: readonly SlotHolder[],
  measure: Measure,
): string {
  const groups = new Map<string, HolderGroup>()
  for (const holder of holders) {
    const place = relative(mainCheckout(ws), holder.checkout) || 'the main checkout'
    const job = holder.job !== null && holder.job !== '' ? `job ${holder.job}, ` : ''
    const key = `${holder.operation}|${job}|${String(holder.pid)}|${place}`
    const label = (since: string) =>
      `${holder.operation} (${job}pid ${String(holder.pid)}, since ${since}) in ${place}`
    groups.set(key, joinGroup(groups.get(key), holder, measure, label))
  }
  return groups.size > 0
    ? [...groups.values()].map((g) => groupText(g, measure)).join('; ')
    : 'nothing'
}
