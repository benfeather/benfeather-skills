import { join } from 'node:path'

import { inCommitHook, listJobs, ToolError, type Job, type Workspace } from 'dev-runtime'

import { claim } from './claim.ts'
import type { HeldLease } from './held-lease.ts'
import { leaseHolder } from './locks.ts'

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

/**
 * Takes the checkout lease only if it is free with nobody in line, waiting for nothing: for a run
 * that can go ahead without it. Returns the lease, or who holds it.
 */
export async function claimIfFree(
  ws: Workspace,
  name: string,
  signal: AbortSignal,
): Promise<{ held: HeldLease } | { holder: string }> {
  try {
    return { held: await claimCheckout(ws, name, signal, 0) }
  } catch (error) {
    if (!(error instanceof ToolError) || error.code !== 'RESOURCE_BUSY') throw error
    return {
      holder: leaseHolder(checkoutLease(ws)) ?? 'another run is in line for the checkout lease',
    }
  }
}
