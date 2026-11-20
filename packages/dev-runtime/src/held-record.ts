// A record a process keeps while it holds or waits for something (a slot grant, a place in a
// queue), beaten so a process in another pid namespace can tell its holder has died (holderGone).

import { atomicJson } from './json-file.ts'
import { beatRecord } from './lock-heartbeat.ts'

/** Writes `record`, which names its holder's `token`, to `path`, and beats it until it is removed. */
export function holdRecord<T extends Readonly<{ token: string }>>(path: string, record: T): void {
  atomicJson(path, record)
  beatRecord(path, record.token)
}
