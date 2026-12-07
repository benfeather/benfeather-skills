// Whether a recorded process lives where this one can see it, so its pid can be judged and signalled.

import { pidNamespace } from './pid-namespace.ts'

/**
 * Whether this process can observe a recorded process: it was recorded in this pid namespace, or
 * the record (written before namespaces were) or this process can't say. Another namespace's pid
 * names nothing here, or another process, so it is neither judged dead by its pid nor signalled.
 * @param record - The record, by its namespace.
 * @returns Whether it can.
 */
export function observable(record: Readonly<{ namespace?: string }>): boolean {
  const here = pidNamespace()
  return (
    record.namespace === undefined ||
    record.namespace === '' ||
    here === '' ||
    record.namespace === here
  )
}
