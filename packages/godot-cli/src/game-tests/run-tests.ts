// test's run: the tests it found, narrowed by a reach, and their play through GUT.

import type { Selection } from '../change/select.ts'
import { config } from '../core/config.ts'
import { holderName, withTurn } from '../core/engine-admission.ts'
import { engineClaims } from '../core/engine-limits.ts'
import type { Context } from '../core/operations.ts'
import { chooseTests } from './choose-tests.ts'
import { runConfiguredTests } from './command.ts'
import { playTests } from './play.ts'
import { type GutPick, requireGut, testLimit } from './run.ts'
import { chosenTests } from './test-functions.ts'

/** Picks tests by a change on the checkout as it is now; undefined without a change to pick by. */
export type SelectByChange = (now: Context) => Selection<string> | undefined

/**
 * Runs the named tests, or every one, through GUT; a selection by change narrows every one to those
 * it names, `pick.testFunction` to those declaring a function whose name contains it, and the
 * result's note says how many ran and why. A run with nothing to play, or that can't play, says so
 * at once. Else it queues for its first engine with the checkout lease set down (withTurn), then
 * picks the tests again on the checkout as it finds it: the import, the first shard or the
 * configured command run in that engine, and the other shards take their own, the lease held, as
 * the first plays the checkout.
 * @param ctx - The operation's context.
 * @param names - The names.
 * @param select - Picks tests by the change, if the run has one.
 * @param pick - The pick.
 * @returns What it gives.
 */
export async function runTests(
  ctx: Context,
  names: readonly string[],
  select: SelectByChange,
  pick: GutPick,
): Promise<unknown> {
  if (!config(ctx.ws).tests.command) {
    const found = chooseTests(ctx, names, select(ctx))
    if ('result' in found) return found.result
    // What playTests would refuse once the run had queued.
    requireGut(ctx)
    chosenTests(ctx.ws, found.tests, { testFunction: pick.testFunction })
  }
  const turn = { operation: holderName(ctx, 'test'), engines: engineClaims(ctx.ws) }
  // The run's end is wrapped, so the turn ends with the first shard and not with the last.
  const { end } = await withTurn(ctx, turn, async (now): Promise<{ end: unknown }> => {
    const { command } = config(now.ws).tests
    if (command) return { end: await runConfiguredTests(now, command, names) }
    const chosen = chooseTests(now, names, select(now))
    if ('result' in chosen) return { end: chosen.result }
    const { promise: firstEnded, resolve: ended } = Promise.withResolvers<void>()
    const { tests, note } = chosen
    const played = playTests(ctx, tests, { note, ...pick }, { ctx: now, ended })
    await Promise.race([firstEnded, played])
    return { end: played }
  })
  return end
}

/**
 * The caps a play of `count` tests runs under: the whole run's seconds, and each test function's.
 * @param ctx - The operation's context.
 * @param count - The count.
 * @returns The caps a play of `count` tests runs under.
 */
export const playCaps = (ctx: Context, count: number): { limit: number; testBudget: number } => ({
  limit: testLimit(count, ctx.env),
  testBudget: config(ctx.ws).tests.testBudget,
})
