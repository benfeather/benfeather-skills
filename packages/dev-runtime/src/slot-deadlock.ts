// Deadlock between nested launches: when every holder of a pool waits, through its processes, on a
// launch in the queue that can't fit, the latest nested waiter fails so its chain gives slots back.

import { before, sum, type SlotHolder } from './pool-record.ts'
import { holderOf, refusalError } from './refusal.ts'
import { describeHolders, type Measure } from './slot-pool.ts'
import type { Workspace } from './workspace.ts'

/**
 * The waiter to fail when the pool can never move: every holder waits, through its processes, on a
 * launch in the queue (as two `render run -- scenario run` chains on a small pool do), and the
 * first in the queue doesn't fit. Failing the latest nested waiter lets its chain end and give its
 * slots back.
 */
function deadlockVictim(
  size: number,
  holders: readonly SlotHolder[],
  queue: readonly SlotHolder[],
): SlotHolder | undefined {
  const ordered = queue.toSorted((a, b) => (before(a, b) ? -1 : 1))
  const first = ordered[0]
  if (first === undefined || size - sum(holders, size) >= first.slots) return undefined
  const parents = new Map(holders.map((h) => [h.token, h.parent]))
  const blocked = new Set<string>()
  for (const waiter of ordered) {
    for (
      let token = waiter.parent;
      token !== undefined && token !== '' && !blocked.has(token);
      token = parents.get(token)
    )
      blocked.add(token)
  }
  if (!holders.every((h) => blocked.has(h.token))) return undefined
  return ordered.findLast((w) => w.parent !== undefined)
}

/**
 * The stalls after this poll: 0 unless this launch is the deadlock's victim; it fails when it is on
 * two polls in a row.
 */
export function checkDeadlock(
  entry: Readonly<Measure & { ws: Workspace; me: SlotHolder; source: string }>,
  holders: readonly SlotHolder[],
  queue: readonly SlotHolder[],
  stalls: number,
): number {
  const { ws, size, me } = entry
  if (deadlockVictim(size, holders, queue)?.token !== me.token) return 0
  if (stalls + 1 < 2) return stalls + 1
  const held = sum(holders, size)
  const instead = `Run nested launches such as render run -- scenario run one at a time, or raise the pool (GODOT_DEV_SLOTS, or ${entry.source}).`
  throw refusalError(
    'SLOTS_DEADLOCK',
    `Engine slot deadlock: ${me.operation} wants ${me.slots} more of the pool's ${size} slots, but ${describeHolders(ws, holders, entry)} hold ${held}, and each waits on a launch queued inside it, so none will be given back. This launch fails so the others can go on. ${instead}`,
    {
      refused: `${me.slots} more of the pool's ${size} engine slots`,
      heldBy: holders.map((h) => holderOf(h)),
      instead,
    },
    { legacy: { size, held, wants: me.slots, queued: queue.length } },
  )
}
