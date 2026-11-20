// A launch's holder record: the one it makes to queue and hold slots with, and the one its parent
// launch holds and passes down to it.

import { randomUUID } from 'node:crypto'
import { join } from 'node:path'

import type { Job } from './jobs.ts'
import { alive, processIdentity } from './process-identity.ts'
import { readRecord, type Pool, type SlotHolder } from './slot-pool.ts'
import type { Workspace } from './workspace.ts'

/** The live grant a launch's parent holds of `pool`, which its processes inherit through `env`. */
export function inherited(
  pool: Pool,
  env: Readonly<Record<string, string | undefined>> | undefined,
): SlotHolder | undefined {
  const token = env?.[pool.variable] ?? process.env[pool.variable]
  if (token === undefined || !/^[\w-]+$/u.test(token)) return undefined
  const holder = readRecord(join(pool.directory, 'holders', `${token}.json`))
  return holder !== undefined && alive(holder.pid, holder.identity) ? holder : undefined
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
    pid: process.pid,
    identity: processIdentity(process.pid),
    slots: slots.extra,
    covers: slots.need,
    operation,
    checkout: ws.root,
    job: job?.record.id ?? null,
    since: new Date().toISOString(),
    ...(parent ? { parent: parent.token } : {}),
  }
}
