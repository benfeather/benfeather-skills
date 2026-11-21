// A GUT run's shards played at once, each on a private project, and merged into one run.

import { existsSync, readFileSync, writeFileSync } from 'node:fs'

import { type Context, jobOf } from '../core/operations.ts'
import { inEngineProject } from '../engine/godot.ts'
import { runLines } from '../engine/run-output.ts'
import { mergeJunit } from './junit.ts'
import { type GutRun, runGut, testLimit } from './run.ts'
import { testScratch } from './scratch.ts'
import { mergeRuns, shardName } from './shards.ts'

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

/**
 * The shards played at once, each its own GUT process taking its own engine slot and memory claim,
 * then merged: gut.log holds each shard's log (logs/gut-<n>.log) under its name, gut.junit.xml
 * their reports, and the run's seconds are its longest shard's. A shard that could not start fails
 * the play once every other has ended.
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
