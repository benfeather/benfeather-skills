// A pool's record as its status shows it: its holder record, marked stale when its process is gone.

import type { SlotHolder } from './slot-holder.ts'

/**
 * A holder or waiter as the pool's status shows it: stale when its process is gone (holderGone, by
 * the record's own heartbeat).
 */
export type PoolRecord = SlotHolder & { readonly stale?: true }
