// A record a process keeps while it holds or waits for something (a slot grant, a place in a
// queue), beaten so a process in another pid namespace can tell its holder has died (holderGone).

import { beatRecord } from './beat-record.ts'
import { atomicJson } from './json-file.ts'
import { stamped } from './protocol.ts'

/**
 * Writes `record`, which names its holder's `token`, to `path` in this runtime's protocol, and beats
 * it until it is removed.
 * @param path - Where the record goes.
 * @param record - The record.
 */
export function holdRecord(path: string, record: Readonly<{ token: string }>): void {
  atomicJson(path, stamped(record))
  beatRecord(path, record.token)
}
