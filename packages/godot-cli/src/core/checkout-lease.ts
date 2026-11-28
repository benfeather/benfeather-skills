import { join } from 'node:path'

import { listJobs, type Workspace } from 'dev-runtime'

import { claim } from './claim.ts'
import { inCommitHook } from './context.ts'
import type { HeldLease } from './held-lease.ts'
import { type Job } from './jobs.ts'

export type { HeldLease } from './held-lease.ts'

/** Where a checkout's lease lives in its state directory. */
const checkoutLease = (ws: Workspace) => join(ws.state, 'locks/workspace')

/** An operation's name in lease messages: under the commit hook, they hold up the commit. */
const leaseHolderName = (name: string) => (inCommitHook() ? `git commit's gate (${name})` : name)

function claimCheckout(
  ws: Workspace,
  name: string,
  signal: AbortSignal,
  waitMs: number,
): Promise<HeldLease> {
  // Recover interrupted owners and their child groups before reusing resources.
  listJobs(ws)
  return claim(checkoutLease(ws), leaseHolderName(name), signal, waitMs)
}

/**
 * Waits up to `waitMs` for the checkout lease when the operation is exclusive; a queued job's
 * cancel stops the wait.
 */
export async function claimFor(
  ws: Workspace,
  name: string,
  {
    exclusive,
    waitMs,
    signal,
    job,
  }: Readonly<{
    exclusive: boolean
    waitMs: number
    signal: AbortSignal
    job: Job | undefined
  }>,
): Promise<HeldLease | undefined> {
  if (!exclusive) return undefined
  const waiting = job ? AbortSignal.any([signal, job.signal]) : signal
  const held = await claimCheckout(ws, name, waiting, waitMs)
  job?.begin()
  return held
}
