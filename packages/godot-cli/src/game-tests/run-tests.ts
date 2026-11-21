// test's run: the tests it found, narrowed by a reach, and their play through GUT.

import { existsSync, readFileSync, writeFileSync } from 'node:fs'

import { memoryPool, poolStatus } from 'dev-runtime'

import { config, minShardFiles } from '../core/config.ts'
import { localPath } from '../core/context.ts'
import { engineMemory, godotPool } from '../core/engine-limits.ts'
import { type Context, jobOf } from '../core/operations.ts'
import { inEngineProject, ensureImportCache } from '../engine/godot.ts'
import { runLines } from '../engine/run-output.ts'
import { runConfiguredTests } from './command.ts'
import { gutTimes, recordGutTimes } from './gut-times.ts'
import { mergeJunit } from './junit.ts'
import { reachNote, type TestReach } from './reach.ts'
import { passLines, testsFailed } from './report.ts'
import { type GutRun, requireGut, runGut, testLimit } from './run.ts'
import { mergeRuns, partition, shardCount, shardName, type ShardRoom } from './shards.ts'
import { scratchWritten, testScratch } from './scratch.ts'
import { selectTests } from './select.ts'

/**
 * Runs the named tests, or every one, through GUT; `select` narrows every one to those a change
 * reaches, and the result's note says how many ran and why.
 */
export async function runTests(
  ctx: Context,
  names: readonly string[],
  select?: (tests: readonly string[]) => TestReach,
  grep?: RegExp,
): Promise<unknown> {
  const policy = config(ctx.ws).tests
  const command = policy.command
  if (command) {
    // The configured runner reads the names itself.
    const importCache = await ensureImportCache(ctx)
    return inEngineProject(ctx, 'tests_project', async (project) => {
      const scratch = testScratch(ctx, project)
      return {
        log: await runConfiguredTests(ctx, project, command, names),
        passed: true,
        ...scratchWritten(scratch),
        ...(importCache ? { importCache } : {}),
      }
    })
  }
  const every = selectTests(ctx, names)
  if (every.length === 0)
    return { skipped: true, reason: `No ${policy.suffix} GUT tests under ${policy.directory}/.` }
  const reach = select === undefined ? undefined : select(every)
  const tests = reach?.tests ?? every
  const note = reach === undefined ? undefined : reachNote(reach, every.length)
  if (tests.length === 0) return { passed: 0, note }
  return playTests(ctx, tests, { note, grep })
}

/** The caps a play of `count` tests runs under: the whole run's seconds, and each test function's. */
export const playCaps = (ctx: Context, count: number): { limit: number; testBudget: number } => ({
  limit: testLimit(count, ctx.env),
  testBudget: config(ctx.ws).tests.testBudget,
})

/** What bounds this run's shards as it starts: the profile, and the machine's free slots and memory. */
function shardRoom(ctx: Context): ShardRoom {
  const memory = engineMemory(ctx.ws, 1, { claim: 'headless' })
  const pool = poolStatus(memoryPool())
  return {
    most: config(ctx.ws).tests.shards,
    fewest: minShardFiles,
    freeSlots: poolStatus(godotPool(ctx.ws)).free,
    freeClaims:
      memory === undefined || pool.size === 0 ? undefined : Math.floor(pool.free / memory.claimBytes),
  }
}

/** A played run: its verdicts merged from its shards, and its scratch folder. */
type Played = Readonly<{ gut: GutRun; scratch: string }>

/** One shard's GUT run, on a private project of its own, logged as `log`. */
function playShard(
  ctx: Context,
  tests: readonly string[],
  { project, log, grep }: Readonly<{ project: string; log: string; grep?: RegExp | undefined }>,
): Promise<Readonly<{ run: GutRun; scratch: string }>> {
  return inEngineProject(ctx, project, async (root) => {
    const scratch = testScratch(ctx, root)
    const run = await runGut(ctx, root, tests, {
      log,
      limit: testLimit(tests.length, ctx.env),
      ...(grep === undefined ? {} : { grep }),
    })
    return { run, scratch }
  })
}

/**
 * The shards played at once, each its own GUT process taking its own engine slot and memory claim,
 * then merged: gut.log holds each shard's log (logs/gut-<n>.log) under its name, gut.junit.xml
 * their reports, and the run's seconds are its longest shard's. A shard that could not start fails
 * the play once every other has ended.
 */
async function playShards(
  ctx: Context,
  tests: readonly string[],
  shards: readonly (readonly string[])[],
  grep: RegExp | undefined,
): Promise<Played> {
  const job = jobOf(ctx)
  if (shards.length === 1) {
    const { run, scratch } = await playShard(ctx, tests, {
      project: 'tests_project',
      log: job.log('gut'),
      grep,
    })
    return { gut: run, scratch }
  }
  const settled = await Promise.allSettled(
    shards.map((shard, i) =>
      playShard(ctx, shard, { project: `tests_project_${i + 1}`, log: job.log(`gut-${i + 1}`) }),
    ),
  )
  const played = settled.map((each) => {
    if (each.status === 'rejected') throw each.reason
    return each.value
  })
  const runs = played.map(({ run }, i) => ({ tests: shards[i] ?? [], run }))
  const log = job.log('gut')
  const text = runs
    .map(({ tests: files, run }, i) => {
      const own = run.log !== null && existsSync(run.log) ? readFileSync(run.log, 'utf8') : ''
      return `==== ${shardName(i, runs.length, files.length)}: ${run.log ?? 'no log'} ====\n${own}`
    })
    .join('\n')
  writeFileSync(log, text)
  const junit = log.replace(/\.log$/u, '.junit.xml')
  writeFileSync(
    junit,
    mergeJunit(runs.map(({ run }) => (existsSync(run.junit) ? readFileSync(run.junit, 'utf8') : ''))),
  )
  const seconds = Math.max(...runs.map(({ run }) => run.seconds))
  const gut = mergeRuns(tests, runs, {
    log,
    junit,
    seconds,
    ...(grep === undefined ? {} : { lines: runLines(text, grep) }),
  })
  return { gut, scratch: played[0]?.scratch ?? '' }
}

/** Keeps each file's seconds from the shards that ran whole, for the next run's balance. */
function recordTimes(ctx: Context, gut: Readonly<GutRun>): void {
  if (gut.problem === undefined) recordGutTimes(ctx.ws, gut.results)
}

/**
 * Plays the tests, by path, through GUT on private engine projects: a run of at least twice
 * minShardFiles files splits into shards (shardCount) of even recent seconds, played at once and
 * merged, and a smaller one is one process. `note` says how they were picked, in the result or the
 * failure, and `grep` picks the log lines they return. A test may write scratch under res://.tmp/,
 * which stays in the job (testScratch), one folder for every shard.
 *
 * @throws ToolError TESTS_FAILED naming each failed test, or GUT's and the engine's own.
 */
export async function playTests(
  ctx: Context,
  tests: readonly string[],
  { note, grep }: Readonly<{ note?: string | undefined; grep?: RegExp | undefined }> = {},
): Promise<Record<string, unknown>> {
  requireGut(ctx)
  for (const test of tests) localPath(ctx.ws, test, true)
  const importCache = await ensureImportCache(ctx)
  const cache = importCache ? { importCache } : {}
  const shards = partition(tests, gutTimes(ctx.ws), shardCount(tests.length, shardRoom(ctx)))
  const { gut, scratch } = await playShards(ctx, tests, shards, grep)
  recordTimes(ctx, gut)
  const split = shards.length > 1 ? { shards: shards.length } : {}
  if (gut.problem !== undefined || gut.results.some((r) => !r.ok))
    throw testsFailed(gut, importCache, {
      ...(note === undefined ? {} : { note }),
      ...(grep === undefined ? {} : { grep }),
      ...scratchWritten(scratch),
    })
  return {
    passed: gut.results.length,
    ...(note === undefined ? {} : { note }),
    tests: passLines(gut),
    ...gut.lines,
    ...scratchWritten(scratch),
    seconds: gut.seconds,
    ...split,
    log: gut.log,
    junit: gut.junit,
    ...cache,
  }
}
