// A wide GUT run's shards: how many, which files each plays, and their runs merged back into the one
// run the callers read. Each shard is a GUT process of its own (run-tests.ts plays them at once).

import { median } from '../scene/motion.ts'
import type { GutRun } from './run.ts'

/** What bounds a run's shard count: the profile and the machine's capacity, not what is free. */
export interface ShardRoom {
  /** The profile's tests.shards. */
  readonly most: number
  /** The fewest files a shard plays. */
  readonly fewest: number
  /** The machine's Godot pool's size. */
  readonly slots: number
  /** Headless claims the machine's engine memory budget holds; undefined with admission off. */
  readonly claims: number | undefined
}

/**
 * How many shards a run of `files` plays in: at most tests.shards, no shard under `fewest` files,
 * and no more than the pool's slots and engine memory budget hold, whatever is free, so a shard the
 * machine can't start yet queues like any launch rather than the run playing alone; 1 at the
 * least.
 */
export function shardCount(files: number, room: Readonly<ShardRoom>): number {
  const bounds = [room.most, Math.floor(files / room.fewest), room.slots]
  if (room.claims !== undefined) bounds.push(room.claims)
  return Math.max(1, Math.min(...bounds))
}

/**
 * The tests split into `count` shards of even expected seconds: each file weighs its recent median
 * (`times`), a file with none the median of those that have one (1 s when none has), and the
 * heaviest goes first to the lightest shard. Each shard keeps its files in the run's order, and an
 * empty shard is dropped.
 */
export function partition(
  tests: readonly string[],
  times: ReadonlyMap<string, number>,
  count: number,
): string[][] {
  const known = tests.map((test) => times.get(test)).filter((s) => s !== undefined)
  const unknown = known.length === 0 ? 1 : median(known)
  const weighed = tests
    .map((test, index) => ({ test, index, seconds: times.get(test) ?? unknown }))
    .toSorted((a, b) => b.seconds - a.seconds || a.index - b.index)
  const shards = Array.from({ length: Math.max(1, count) }, () => ({
    seconds: 0,
    files: [] as { test: string; index: number }[],
  }))
  for (const file of weighed) {
    const lightest = shards.reduce((least, shard) =>
      shard.seconds < least.seconds ? shard : least,
    )
    lightest.seconds += file.seconds
    lightest.files.push(file)
  }
  return shards
    .filter((shard) => shard.files.length > 0)
    .map((shard) => shard.files.toSorted((a, b) => a.index - b.index).map((file) => file.test))
}

/** One shard's run: its files and how GUT played them. */
export type ShardRun = Readonly<{ tests: readonly string[]; run: GutRun }>

/** Where the merged run's log and report are, its seconds, and its log's grep lines. */
export type MergedOutputs = Readonly<{
  log: string
  junit: string
  seconds: number
  lines?: GutRun['lines']
}>

/** A shard's name in a merged message: `shard 2 of 4 (51 files)`. */
export const shardName = (index: number, count: number, files: number): string =>
  `shard ${index + 1} of ${count} (${files} files)`

/** The shards' texts that are set, each under its shard's name, joined by `join`. */
function named(
  shards: readonly ShardRun[],
  pick: (run: GutRun) => string | undefined,
  join: string,
): string | undefined {
  const parts = shards.flatMap(({ tests, run }, i) => {
    const text = pick(run)
    return text === undefined ? [] : [`${shardName(i, shards.length, tests.length)}: ${text}`]
  })
  return parts.length === 0 ? undefined : parts.join(join)
}

/**
 * The shards' runs as one, as a single process's would read: every file's verdict in the run's
 * order, each shard's problem under its name (a hang, leak at exit or exit no failure explains in
 * any fails the whole), the first failing exit, and the merged log and report.
 */
export function mergeRuns(
  order: readonly string[],
  shards: readonly ShardRun[],
  outputs: MergedOutputs,
): GutRun {
  const verdicts = new Map(shards.flatMap(({ run }) => run.results.map((r) => [r.test, r])))
  const kept = shards.flatMap(({ run }) => (run.kept === undefined ? [] : [run.kept]))
  const problem = named(shards, (run) => run.problem, '; ')
  const backtrace = named(shards, (run) => run.backtrace, '\n\n')
  return {
    results: order.flatMap((test) => {
      const verdict = verdicts.get(test)
      return verdict === undefined ? [] : [verdict]
    }),
    problem,
    exitCode: shards.find(({ run }) => run.exitCode !== 0)?.run.exitCode ?? 0,
    timedOut: shards.some(({ run }) => run.timedOut),
    seconds: outputs.seconds,
    log: outputs.log,
    junit: outputs.junit,
    hasBacktrace: shards.some(({ run }) => run.hasBacktrace),
    hasStacks: shards.some(({ run }) => run.hasStacks),
    ...(backtrace === undefined ? {} : { backtrace }),
    ...(kept.length === 0 ? {} : { kept: kept.join(' and ') }),
    ...(outputs.lines === undefined ? {} : { lines: outputs.lines }),
  }
}
