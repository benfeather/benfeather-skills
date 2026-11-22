// play's import: the checkout lease for that import alone, so a human's play never waits on an
// agent's run.

import { claimIfFree } from '../core/checkout-lease.ts'
import type { HeldLease } from '../core/held-lease.ts'
import type { Context } from '../core/operations.ts'
import { currentImportCache } from '../import/cache-refresh.ts'
import { importCacheDrift } from '../import/state.ts'

/** A stale import cache play left as it was, as another run held the checkout lease. */
export interface SkippedImport {
  readonly skipped: true
  /** Why, naming the lease's holder. */
  readonly reason: string
  readonly classes?: readonly string[]
  readonly assets?: readonly string[]
}

/** The context an import runs in while it holds `held`, as an exclusive operation's would. */
function holding(ctx: Context, held: HeldLease): Context {
  return {
    ...ctx,
    signal: AbortSignal.any([ctx.signal, held.lost]),
    env: { ...ctx.env, ...held.handover },
    checkout: held,
  }
}

/**
 * Brings the import cache up to date before the game plays (currentImportCache), holding the
 * checkout lease for that import alone. A current cache needs no lease. A stale one whose lease
 * another run holds (an agent's scenario run) stays as it is, and the game plays on it: an import
 * would rewrite the cache under that run, and waiting for it would keep a human from the game.
 */
export async function playImport(
  ctx: Context,
): Promise<Awaited<ReturnType<typeof currentImportCache>> | SkippedImport> {
  const { classes, assets } = importCacheDrift(ctx.ws)
  if (classes.length === 0 && assets.length === 0) return null
  const lease = await claimIfFree(ctx.ws, 'play', ctx.signal)
  if ('holder' in lease) {
    const reason = `play started on the current import without importing, as ${lease.holder}: once it ends, run godot-dev import (or play again) if the game lacks what changed`
    console.error(reason)
    return {
      skipped: true,
      reason,
      ...(classes.length > 0 ? { classes } : {}),
      ...(assets.length > 0 ? { assets } : {}),
    }
  }
  try {
    return await currentImportCache(holding(ctx, lease.held))
  } finally {
    lease.held.release()
  }
}
