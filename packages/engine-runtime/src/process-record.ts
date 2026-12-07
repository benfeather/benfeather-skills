// How a record names a process so a later look can find it again, or tell it is gone.

import { pidNamespace } from './pid-namespace.ts'
import { processIdentity } from './process-identity.ts'

/** A process as a record names it: its pid, its start time and the pid namespace it was seen in. */
export type RecordedProcess = Readonly<{
  pid: number
  identity: string
  namespace: string
}>

/**
 * Process `pid` as this process sees it, for a job or child record.
 * @param pid - The process.
 * @returns Its record.
 */
export function processRecord(pid: number): RecordedProcess {
  return { pid, identity: processIdentity(pid), namespace: pidNamespace() }
}
