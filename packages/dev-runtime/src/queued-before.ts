import type { SlotHolder } from './slot-holder.ts'

/** Whether `a` came before `b` in the queue: the earlier, then the lower token. */
export const queuedBefore = (a: SlotHolder, b: SlotHolder): boolean =>
  a.since < b.since || (a.since === b.since && a.token < b.token)
