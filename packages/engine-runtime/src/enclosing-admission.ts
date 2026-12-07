// What the admission a run is nested in holds, for a tool's own locks to honour it: the checkout
// lease it hands down, and whether it holds engine slots or memory, inside which nothing may queue.

import { liveAdmission } from './admission-record.ts'
import { heldEntry } from './admission-scope.ts'
import type { Admission, Caller } from './admission-types.ts'

/**
 * The enclosing admission's checkout, and what it holds there: the checkout lease, and engine
 * grants (slots or a memory claim).
 */
export type Enclosing = Readonly<{ checkout: string; lease: boolean; engines: boolean }>

/**
 * What `inside` holds: an admission this process granted, or the live one a root caller's
 * environment names (ENGINE_RUNTIME_ADMISSION, handed down by a parent process); undefined for a root
 * caller inside none.
 *
 * @throws ToolError INVALID_ARGUMENT for an admission already released.
 * @param inside - An admission, or a root caller's environment and machine.
 * @returns What encloses it: its checkout lease, engines and GPU, or undefined.
 */
export function enclosingAdmission(
  inside: Admission | Pick<Caller, 'env' | 'machine'>,
): Enclosing | undefined {
  const record =
    'machine' in inside ? liveAdmission(inside.machine.pools, inside.env) : heldEntry(inside).record
  if (record === undefined) return undefined
  return {
    checkout: record.checkout,
    lease: record.lease,
    engines: record.slots !== undefined || record.memory !== undefined,
  }
}
