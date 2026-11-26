// A launch's holder record: the one it makes to queue and hold slots with, and the one its parent
// launch holds and passes down to it.

import { randomUUID } from 'node:crypto'
import { join } from 'node:path'

import { holderGone } from './holder-gone.ts'
import type { Job } from './jobs.ts'
import { settleBudget, type OwnBudget } from './pool-budget.ts'
import { readRecord, type SlotHolder } from './pool-record.ts'
import { processRecord } from './process-record.ts'
import { memoryHeldVariable, poolsRoot, type Measure, type Pool } from './slot-pool.ts'
import type { Workspace } from './workspace.ts'

/** The live grant a launch's parent holds of `pool`, which its processes inherit through `env`. */
export function inherited(
  pool: Pick<Pool, 'directory' | 'variable'>,
  env: Readonly<Record<string, string | undefined>> | undefined,
): SlotHolder | undefined {
  return liveGrant(pool.directory, env?.[pool.variable] ?? process.env[pool.variable])
}

/** The live holder record `token` names in the pool at `directory`, if any. */
export function liveGrant(directory: string, token: string | undefined): SlotHolder | undefined {
  if (token === undefined || !/^[\w-]+$/u.test(token)) return undefined
  const path = join(directory, 'holders', `${token}.json`)
  const holder = readRecord(path)
  return holder !== undefined && !holderGone(path, holder) ? holder : undefined
}

/** A launch's grant record, before it is granted. */
export function holderRecord(
  ws: Workspace,
  operation: string,
  slots: Readonly<{
    extra: number
    need: number
    job: Job | undefined
    parent: SlotHolder | undefined
  }>,
): SlotHolder {
  const { job, parent } = slots
  return {
    token: randomUUID(),
    ...processRecord(process.pid),
    slots: slots.extra,
    covers: slots.need,
    operation,
    checkout: ws.root,
    job: job?.record.id ?? null,
    since: new Date().toISOString(),
    ...(parent ? { parent: parent.token } : {}),
  }
}

/** `record` given to process `pid`: it names that process, so it is held until that one exits. */
export const ownedBy = (record: SlotHolder, pid: number): SlotHolder => ({
  ...record,
  ...processRecord(pid),
})

/**
 * Whether a launch whose processes see `env` (else this process's environment) runs inside a live
 * memory claim: an engine's, which waits for nothing, so a launch inside it takes what is free or
 * fails RESOURCE_BUSY at once.
 */
export function inMemoryClaim(
  env: Readonly<Record<string, string | undefined>> | undefined = process.env,
): boolean {
  const claims = { directory: join(poolsRoot(), 'memory'), variable: memoryHeldVariable }
  return inherited(claims, env) !== undefined
}

/** The note of a launch that wants more than the whole pool. */
export const capNote = (operation: string, count: number, { size, amount }: Measure): string =>
  `${operation} wants ${amount(count)}, more than the pool's ${amount(size)}: it took all of it, so it runs alone.`

/**
 * A launch's claim as the pool's lock finds it: the budget it judges the pool by (settleBudget),
 * and its record capped at that size with a note, so a run that wants more than the whole pool
 * takes all of it and runs alone (with no holder beside it, even at a size of 0); a claim of
 * nothing with admission off.
 */
export function claimUnderLock(
  pool: Readonly<
    Measure & {
      ws: Workspace
      source: string
      budget: OwnBudget | undefined
      /** Set for a pool each launch sizes for itself: its record names the size it judged by. */
      unsized: number | undefined
      /** What the launch wants before any cap, and what its parent's grant covers of it. */
      count: number
      covered: number
    }
  >,
  me: SlotHolder,
  waiting: boolean,
  others: readonly SlotHolder[],
): { size: number; source: string; me: SlotHolder; capped: string | undefined } {
  const own = pool.budget
  const budget = own === undefined ? undefined : settleBudget({ ...pool, own, waiting }, me, others)
  const size = budget?.size ?? pool.size
  const off = budget?.off === true
  const need = off ? 0 : Math.min(pool.count, size)
  return {
    size,
    source: budget?.source ?? pool.source,
    me: {
      ...me,
      slots: Math.max(0, need - pool.covered),
      covers: need,
      ...(budget === undefined ? {} : { budget }),
      ...(pool.unsized === undefined ? {} : { of: size }),
    },
    capped:
      pool.count > size && !off ? capNote(me.operation, pool.count, { ...pool, size }) : undefined,
  }
}
