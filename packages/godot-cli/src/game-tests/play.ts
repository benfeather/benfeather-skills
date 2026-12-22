// test's play of the tests it picked: their shards through GUT, and the run's result or failure.

import type { Context } from '../core/operations.ts'
import { ensureImportCache } from '../engine/godot.ts'
import type { VerdictData } from '../verdict/verdict.ts'
import { recordGutTimes } from './gut-times.ts'
import { playShards, type FirstShard } from './play-shards.ts'
import { launchFailed, requireTestsPassed } from './report.ts'
import { type GutPick, type GutRun, requireGut } from './run.ts'
import { scratchWritten } from './scratch.ts'
import { planShards } from './shard-plan.ts'
import { chosenTests } from './test-functions.ts'

/**
 * Keeps each file's seconds from the shards that ran whole, for the next run's balance.
 * @param ctx - The operation's context.
 * @param gut - GUT's run.
 */
async function recordTimes(ctx: Context, gut: Readonly<GutRun>): Promise<void> {
  if (gut.problem === undefined) await recordGutTimes(ctx.ws, gut.results)
}

/**
 * Plays the tests, by path, through GUT on private engine projects: a run of at least twice
 * minShardFiles files splits into shards (shardCount) of even recent seconds, played at once and
 * merged, and a smaller one is one process. `note` says how they were picked, in the result or the
 * failure, `grep` picks the log lines they return, and `testFunction` the test functions GUT runs
 * (those whose names contain it). A test may write scratch under res://.tmp/, which stays in the
 * job (testScratch), a folder of its own for each shard.
 *
 * @param ctx - The operation's context.
 * @param picked - What was picked.
 * @param options - Its options.
 * @param options.note - The note.
 * @param options.grep - The grep.
 * @param options.testFunction - The test function.
 * @param first - Where the import and the first shard run, when the caller took an engine for them.
 * @returns The run's verdict and cases (verdictData), its log and report, beside how it ran.
 * @throws ToolError NO_TESTS when no test declares `testFunction`, naming those they declare;
 *   TESTS_FAILED naming each failed test, or GUT's and the engine's own: a shard's rejected launch
 *   keeps its code and `retryable`, with the other shards' verdicts (launchFailed).
 */
export async function playTests(
  ctx: Context,
  picked: readonly string[],
  { note: given, grep, testFunction }: Readonly<{ note?: string | undefined } & GutPick>,
  first?: FirstShard,
): Promise<VerdictData & Record<string, unknown>> {
  requireGut(ctx)
  const { tests, note } = chosenTests(ctx.ws, picked, { note: given, testFunction })
  const importCache = await ensureImportCache(first?.ctx ?? ctx)
  const cache = importCache ? { importCache } : {}
  const shards = planShards(ctx, tests)
  const { gut, scratch, launch } = await playShards(ctx, tests, shards, {
    grep,
    testFunction,
    first,
  })
  await recordTimes(ctx, gut)
  if (launch !== undefined) throw launchFailed(launch, tests, gut, scratchWritten(scratch).scratch)
  const split = shards.length > 1 ? { shards: shards.length } : {}
  const verdict = requireTestsPassed(tests, gut, importCache, {
    ...(note === undefined ? {} : { note }),
    ...(grep === undefined ? {} : { grep }),
    ...scratchWritten(scratch),
  })
  return {
    ...verdict,
    ...(note === undefined ? {} : { note }),
    ...gut.lines,
    ...scratchWritten(scratch),
    seconds: gut.seconds,
    ...split,
    log: gut.log,
    junit: gut.junit,
    ...cache,
  }
}
