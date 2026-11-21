// A GUT run's shards played at once, each on a private project, and merged into one run.

import { existsSync, readFileSync, writeFileSync } from 'node:fs'

import { ToolError } from 'dev-runtime'

import { type Context, jobOf } from '../core/operations.ts'
import { inEngineProject } from '../engine/godot.ts'
import { runLines } from '../engine/run-output.ts'
import { mergeJunit } from './junit.ts'
import { type GutRun, runGut, testLimit } from './run.ts'
import { testScratch } from './scratch.ts'
import { mergeRuns, settleShards, shardName, type ShardEnd, type ShardRun } from './shards.ts'

/** A played run: its verdicts merged from its shards, and its scratch folder. */
export type Played = Readonly<{ gut: GutRun; scratch: string }>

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

/** Why a shard's launch was rejected, as its problem says it. */
function launchProblem(error: unknown): string {
  if (error instanceof ToolError) return `could not start: ${error.code}: ${error.message}`
  return `could not start: ${error instanceof Error ? error.message : String(error)}`
}

/** The run of a shard that never gave one, logged (if at all) as `log`: no verdicts. */
function unplayed(log: string, problem?: string): GutRun {
  return {
    results: [],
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

/** Each shard's run as it ended: played, failed to start, or stopped by a sibling's failure. */
function shardRuns(
  shards: readonly (readonly string[])[],
  ends: readonly ShardEnd<Readonly<{ run: GutRun }>>[],
  logs: readonly string[],
): ShardRun[] {
  return ends.map((end, i) => {
    const tests = shards[i] ?? []
    const log = logs[i] ?? ''
    if (end.kind === 'played') return { tests, run: end.value.run }
    if (end.kind === 'failed') return { tests, run: unplayed(log, launchProblem(end.error)) }
    return { tests, run: unplayed(log), stopped: true }
  })
}

/**
 * The shards played at once, each its own GUT process taking its own engine slot and memory claim,
 * then merged: gut.log holds each shard's log (logs/gut-<n>.log) under its name, gut.junit.xml
 * their reports, and the run's seconds are its longest shard's. A shard that fails as a whole (its
 * launch rejected, a crash, a cap) stops the others (settleShards), and the run reports the
 * verdicts the shards gave, failing with that shard's failure; when none started, its error.
 */
export async function playShards(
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
  const logs = shards.map((_, i) => job.log(`gut-${i + 1}`))
  const ends = await settleShards(shards.length, ctx.signal, (i, signal) =>
    playShard({ ...ctx, signal }, shards[i] ?? [], {
      project: `tests_project_${i + 1}`,
      log: logs[i] ?? '',
    }),
  )
  const played = ends.flatMap((end) => (end.kind === 'played' ? [end.value] : []))
  const failure = ends.find((end) => end.kind === 'failed')
  if (played.length === 0 && failure !== undefined) throw failure.error
  const runs = shardRuns(shards, ends, logs)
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
  return { gut, scratch: played[0]?.scratch ?? '' }
}
