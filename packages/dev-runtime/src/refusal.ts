// A refusal: what an admission would not grant, who holds it, and what to run instead. Every
// refusal is a ToolError whose details carry one, beside any fields its older readers use.

import type { SlotHolder } from './pool-record.ts'
import { ToolError } from './tool-error.ts'

/** One holder a refusal names: the launch or lock holder that has what was refused. */
export type Holder = Readonly<{
  operation: string
  pid: number
  job: string | null
  checkout: string
  since: string
}>

/**
 * What was refused, who holds it (none when nothing a launch holds is in the way, as for the
 * machine's own memory), and what to run instead.
 */
export type Refusal = Readonly<{ refused: string; heldBy: readonly Holder[]; instead: string }>

/**
 * Every code admission refuses with; a busy one names who holds what it was refused. No admission
 * deadlocks on engine slots: a run with engines holds a memory claim, inside which nothing queues.
 */
export type RefusalCode =
  | 'RESOURCE_BUSY'
  | 'BUDGET_CONFLICT'
  | 'GPU_NOT_INHERITED'
  | 'GPU_NOT_EXCLUSIVE'
  | 'LOW_MEMORY'
  | 'MEMORY_FLOOR_UNREACHABLE'
  | 'INVALID_ARGUMENT'

/** A pool record as a refusal names its holder. */
export const holderOf = (record: SlotHolder): Holder => ({
  operation: record.operation,
  pid: record.pid,
  job: record.job,
  checkout: record.checkout,
  since: record.since,
})

/** A lock's owner as a refusal names its holder, the lock standing for its checkout. */
export const ownerOf = (
  owner: Readonly<{ command: string; pid: number; startedAt: string }>,
  lock: string,
): Holder => ({
  operation: owner.command,
  pid: owner.pid,
  job: null,
  checkout: lock,
  since: owner.startedAt,
})

/**
 * The ToolError of a refusal: its details are `refusal`, beside `legacy`, the fields its readers
 * before admission read.
 */
export function refusalError(
  // SLOTS_DEADLOCK: the pool's own check on a waiter queued behind the grant it was launched inside.
  code: RefusalCode | 'SLOTS_DEADLOCK',
  message: string,
  refusal: Refusal,
  options: Readonly<{ legacy?: object; retryable?: boolean }> = {},
): ToolError {
  return new ToolError(
    code,
    message,
    { ...options.legacy, ...refusal },
    { retryable: options.retryable ?? false },
  )
}
