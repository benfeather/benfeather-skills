import { join } from 'node:path'

import { inCommitHook, listJobs, type Workspace } from '@benfeather-skills/engine-runtime'

import { claim } from './claim.ts'
import type { HeldLease } from './held-lease.ts'
import { type Job } from './jobs.ts'

export type { HeldLease } from './held-lease.ts'

/**
 * Where a checkout's lease lives in its state directory.
 * @param ws - The checkout.
 * @returns Where a checkout's lease lives in its state directory.
 */
const checkoutLease = (ws: Workspace) => join(ws.state, 'locks/workspace')

/**
 * An operation's name in lease messages: under the commit hook, they hold up the commit.
 * @param name - The name.
 * @returns An operation's name in lease messages.
 */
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
 * @param ws - The checkout.
 * @param name - The name.
 * @param options - Its options.
 * @param options.exclusive - The exclusive.
 * @param options.waitMs - The wait ms.
 * @param options.signal - Cancels it.
 * @param options.job - The job.
 * @returns The held lease, or none.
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
