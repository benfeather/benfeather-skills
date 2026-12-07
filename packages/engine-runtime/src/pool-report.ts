// A pool as `doctor` reports it.

import { relative } from 'node:path'

import { describeHolders } from './describe-holders.ts'
import { holds } from './holds.ts'
import { mainCheckout } from './main-checkout.ts'
import type { PoolRecord } from './pool-record.ts'
import { poolStatus } from './pool-status.ts'
import type { Pool } from './slot-pool.ts'
import type { Workspace } from './workspace.ts'

/** A pool as doctor reports it: its size, what is held and free, and each holder and waiter. */
export type PoolReport = Readonly<{
  directory: string
  size: number
  source: string
  held: number
  free: number
  summary: string
  holders: readonly Readonly<Record<string, unknown>>[]
  waiting: readonly Readonly<Record<string, unknown>>[]
}>

/**
 * The pool for `doctor`: its size, who holds it and who waits, by checkout, command and job.
 * @param ws - The checkout, against which holders' checkouts are named.
 * @param given - The pool.
 * @returns The report.
 */
export function poolReport(ws: Workspace, given: Pool): PoolReport {
  const pool = poolStatus(given)
  const entry = (r: PoolRecord) => ({
    checkout: relative(mainCheckout(ws), r.checkout) || '.',
    operation: r.operation,
    job: r.job,
    slots: r.slots,
    amount: given.amount(holds(r, pool.size)),
    ...(r.limit === undefined ? {} : { limit: given.amount(r.limit) }),
    pid: r.pid,
    since: r.since,
    ...(r.stale === true ? { stale: true } : {}),
  })
  return {
    directory: pool.directory,
    size: pool.size,
    source: pool.source,
    held: pool.held,
    free: pool.free,
    summary: `${given.amount(pool.held)} of ${given.amount(pool.size)} held by ${describeHolders(
      ws,
      pool.holders.filter((h) => h.stale !== true),
      given,
    )}; ${pool.waiting.filter((w) => w.stale !== true).length} launches waiting`,
    holders: pool.holders.map((r) => entry(r)),
    waiting: pool.waiting.map((r) => entry(r)),
  }
}
