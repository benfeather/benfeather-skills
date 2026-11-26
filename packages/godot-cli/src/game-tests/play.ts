// test's play of the tests it picked: their shards through GUT, and the run's result or failure.

import { localPath } from '../core/context.ts'
import type { Context } from '../core/operations.ts'
import { ensureImportCache } from '../engine/godot.ts'
import type { VerdictData } from '../verdict/verdict.ts'
import { recordGutTimes } from './gut-times.ts'
import { playShards } from './play-shards.ts'
import { launchFailed, requireTestsPassed } from './report.ts'
import { type GutRun, requireGut } from './run.ts'
import { scratchWritten } from './scratch.ts'
import { planShards } from './shard-plan.ts'

/** Keeps each file's seconds from the shards that ran whole, for the next run's balance. */
async function recordTimes(ctx: Context, gut: Readonly<GutRun>): Promise<void> {
  if (gut.problem === undefined) await recordGutTimes(ctx.ws, gut.results)
}

/**
 * Plays the tests, by path, through GUT on private engine projects: a run of at least twice
 * minShardFiles files splits into shards (shardCount) of even recent seconds, played at once and
 * merged, and a smaller one is one process. `note` says how they were picked, in the result or the
 * failure, and `grep` picks the log lines they return. A test may write scratch under res://.tmp/,
 * which stays in the job (testScratch), a folder of its own for each shard.
 *
 * @returns The run's verdict and cases (verdictData), its log and report, beside how it ran.
 * @throws ToolError TESTS_FAILED naming each failed test, or GUT's and the engine's own: a shard's
 *   rejected launch keeps its code and `retryable`, with the other shards' verdicts
 *   (launchFailed).
 */
export async function playTests(
  ctx: Context,
  tests: readonly string[],
  { note, grep }: Readonly<{ note?: string | undefined; grep?: RegExp | undefined }> = {},
): Promise<VerdictData & Record<string, unknown>> {
  requireGut(ctx)
  for (const test of tests) localPath(ctx.ws, test, true)
  const importCache = await ensureImportCache(ctx)
  const cache = importCache ? { importCache } : {}
  const shards = planShards(ctx, tests)
  const { gut, scratch, launch } = await playShards(ctx, tests, shards, grep)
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
