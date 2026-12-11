// A GUT run's shards played at once, each on a private project, and merged into one run.

import { existsSync, readFileSync, writeFileSync } from 'node:fs'

import { asToolError, ToolError } from '@benfeather-skills/engine-runtime'

import { type Context, jobOf } from '../core/operations.ts'
import { inEngineProject } from '../engine/godot.ts'
import { runLines } from '../engine/run-output.ts'
import { printedVerdicts, runningTest } from './cap.ts'
import { type GateTestResult, mergeJunit } from './junit.ts'
import { type GutPick, type GutRun, printedVerdict, runGut, testLimit } from './run.ts'
import { scratchFolder, testScratch } from './scratch.ts'
import { mergeRuns, settleShards, shardName, type ShardEnd, type ShardRun } from './shards.ts'

/**
 * A played run: its verdicts merged from its shards, its scratch folder, and the launch failure
 * that stopped its shards, when one did.
 */
export type Played = Readonly<{ gut: GutRun; scratch: string; launch?: ToolError }>

/**
 * Where and how one shard plays: its project, its log, what it picks, and its number when the run
 * is sharded.
 */
type ShardSite = Readonly<{ project: string; log: string; pick: GutPick; shard?: number }>

/**
 * One shard's GUT run, on a private project and scratch folder of its own, logged as `log`.
 * @param ctx - The operation's context.
 * @param tests - The tests.
 * @param shardSite - The shard site.
 * @param shardSite.project - The project.
 * @param shardSite.log - The log file.
 * @param shardSite.pick - The pick.
 * @param shardSite.shard - The shard.
 * @returns One shard's GUT run, on a private project and scratch folder of its own, logged as
 *   `log`.
 */
function playShard(
  ctx: Context,
  tests: readonly string[],
  { project, log, pick, shard }: ShardSite,
): Promise<Readonly<{ run: GutRun; scratch: string }>> {
  return inEngineProject(ctx, project, async (root) => {
    const scratch = testScratch(ctx, root, shard)
    const run = await runGut(ctx, root, tests, {
      log,
      limit: testLimit(tests.length, ctx.env),
      ...pick,
    })
    return { run, scratch }
  })
}

/**
 * Why a shard's launch was rejected, as its problem says it.
 * @param error - The error.
 * @returns Why a shard's launch was rejected, as its problem says it.
 */
function launchProblem(error: unknown): string {
  if (error instanceof ToolError) return `could not start: ${error.code}: ${error.message}`
  return `could not start: ${error instanceof Error ? error.message : String(error)}`
}

/**
 * The verdicts in the log of a shard that ended without its run: each of its files GUT printed a
 * summary for and had left, and none for the one it was in or those it never reached.
 * @param tests - The tests.
 * @param log - The log file.
 * @returns The verdicts in the log of a shard that ended without its run.
 */
function printedResults(tests: readonly string[], log: string): GateTestResult[] {
  if (!existsSync(log)) return []
  const text = readFileSync(log, 'utf8')
  const printed = printedVerdicts(text)
  const within = runningTest(text)?.file
  return tests.flatMap((test) => {
    const counts = test === within ? undefined : printed.get(test)
    return counts === undefined ? [] : [printedVerdict(test, counts, 'before the run was stopped')]
  })
}

/**
 * The run of a shard that never gave one, logged (if at all) as `log`: the verdicts GUT printed.
 * @param tests - The tests.
 * @param log - The log file.
 * @param problem - The problem.
 * @returns The run of a shard that never gave one, logged.
 */
function unplayed(tests: readonly string[], log: string, problem?: string): GutRun {
  return {
    results: printedResults(tests, log),
    problem,
    exitCode: problem === undefined ? 0 : 1,
    timedOut: false,
    seconds: 0,
    log,
    junit: log.replace(/\.log$/u, '.junit.xml'),
    hasBacktrace: false,
    hasStacks: false,
  }
}

/** A shard's test files, and the log its GUT run writes. */
export type ShardFiles = Readonly<{ tests: readonly string[]; log: string }>

/**
 * Each shard's run as it ended: played, failed to start, or stopped by a sibling's failure.
 *
 * @param ends - How each shard ended.
 * @returns Each shard's files and run.
 */
export function shardRuns(
  ends: readonly ShardEnd<ShardFiles, Readonly<{ run: GutRun }>>[],
): ShardRun[] {
  return ends.map((end) => {
    const { tests, log } = end.shard
    if (end.kind === 'played') return { tests, run: end.value.run }
    if (end.kind === 'failed') return { tests, run: unplayed(tests, log, launchProblem(end.error)) }
    return { tests, run: unplayed(tests, log), stopped: true }
  })
}

/**
 * The shards played at once, each its own GUT process taking its own engine slot and memory claim,
 * then merged: gut.log holds each shard's log (logs/gut-<n>.log) under its name, gut.junit.xml
 * their reports, and the run's seconds are its longest shard's. A shard that fails as a whole (its
 * launch rejected, a crash, a cap) stops the others (settleShards), and the run reports the
 * verdicts the shards gave, a stopped one's as GUT printed them, failing with that shard's failure:
 * a rejected launch is the run's `launch`, and thrown as it is when no shard started.
 * @param ctx - The operation's context.
 * @param tests - The tests.
 * @param shards - The shards.
 * @param gutPick - The gut pick.
 * @param gutPick.grep - The grep.
 * @param gutPick.testFunction - The test function.
 * @returns The shards played at once, each its own GUT process taking its own engine slot and
 *   memory claim, then merged.
 */
export async function playShards(
  ctx: Context,
  tests: readonly string[],
  shards: readonly (readonly string[])[],
  { grep, testFunction }: GutPick,
): Promise<Played> {
  const job = jobOf(ctx)
  if (shards.length === 1) {
    const { run, scratch } = await playShard(ctx, tests, {
      project: 'tests_project',
      log: job.log('gut'),
      pick: { grep, testFunction },
    })
    return { gut: run, scratch }
  }
  const sites = shards.map((files, i) => ({ tests: files, log: job.log(`gut-${i + 1}`) }))
  const ends = await settleShards(sites, ctx.signal, (site, i, signal) =>
    playShard({ ...ctx, signal }, site.tests, {
      project: `tests_project_${i + 1}`,
      log: site.log,
      // The merged log is grepped once, below.
      pick: { testFunction },
      shard: i + 1,
    }),
  )
  const failure = ends.find((end) => end.kind === 'failed')
  const started =
    ends.some((end) => end.kind === 'played') || sites.some(({ log }) => existsSync(log))
  if (failure !== undefined && !started) throw failure.error
  const runs = shardRuns(ends)
  const log = job.log('gut')
  const text = sites
    .map(({ tests: files, log: own }, i) => {
      const lines = existsSync(own) ? readFileSync(own, 'utf8') : ''
      return `==== ${shardName(i, sites.length, files.length)}: ${own} ====\n${lines}`
    })
    .join('\n')
  writeFileSync(log, text)
  const junit = log.replace(/\.log$/u, '.junit.xml')
  writeFileSync(
    junit,
    mergeJunit(
      runs.map(({ run }) => (existsSync(run.junit) ? readFileSync(run.junit, 'utf8') : '')),
    ),
  )
  const seconds = Math.max(...runs.map(({ run }) => run.seconds))
  const gut = mergeRuns(tests, runs, {
    log,
    junit,
    seconds,
    ...(grep === undefined ? {} : { lines: runLines(text, grep) }),
  })
  return {
    gut,
    scratch: scratchFolder(ctx),
    ...(failure === undefined ? {} : { launch: asToolError(failure.error, false) }),
  }
}
