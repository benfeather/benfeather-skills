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
 * @param files - The files.
 * @param room - The room.
 * @returns How many shards a run of `files` plays in.
 */
export function shardCount(files: number, room: Readonly<ShardRoom>): number {
  const bounds = [room.most, Math.floor(files / room.fewest), room.slots]
  if (room.claims !== undefined) bounds.push(room.claims)
  return Math.max(1, Math.min(...bounds))
}

/** A shard being filled: its expected seconds, and its files with their places in the run. */
type Filling = { seconds: number; files: { test: string; index: number }[] }

/**
 * The tests split into `count` shards of at least `fewest` files each and of even expected seconds
 * within that: each file weighs its recent median (`times`), a file with none the median of those
 * that have one (1 s when none has), and the heaviest goes first to the lightest shard, or to the
 * lightest still short of `fewest` once the files left are only enough to fill those. There are no
 * more shards than the files fill to `fewest` each, and each shard keeps its files in the run's
 * order.
 * @param tests - The tests.
 * @param times - The times.
 * @param count - The count.
 * @param fewest - The fewest.
 * @returns The tests split into `count` shards of at least `fewest` files each and of even expected
 *   seconds within that.
 */
export function partition(
  tests: readonly string[],
  times: ReadonlyMap<string, number>,
  count: number,
  fewest: number,
): string[][] {
  const known = tests.map((test) => times.get(test)).filter((s) => s !== undefined)
  const unknown = known.length === 0 ? 1 : median(known)
  const weighed = tests
    .map((test, index) => ({ test, index, seconds: times.get(test) ?? unknown }))
    .toSorted((a, b) => b.seconds - a.seconds || a.index - b.index)
  const least = Math.max(1, fewest)
  const shards: Filling[] = Array.from(
    { length: Math.max(1, Math.min(count, Math.floor(tests.length / least))) },
    () => ({ seconds: 0, files: [] }),
  )
  weighed.forEach((file, placed) => {
    const short = shards.filter((shard) => shard.files.length < least)
    const owed = short.reduce((sum, shard) => sum + least - shard.files.length, 0)
    const open = weighed.length - placed <= owed ? short : shards
    const lightest = open.reduce((light, shard) => (shard.seconds < light.seconds ? shard : light))
    lightest.seconds += file.seconds
    lightest.files.push(file)
  })
  return shards
    .filter((shard) => shard.files.length > 0)
    .map((shard) => shard.files.toSorted((a, b) => a.index - b.index).map((file) => file.test))
}

/**
 * How a shard ended: played to its run, failed to start, or stopped when a sibling failed; with the
 * shard it was.
 */
export type ShardEnd<S, T> = Readonly<{ shard: S }> &
  (
    | Readonly<{ kind: 'played'; value: T }>
    | Readonly<{ kind: 'failed'; error: unknown }>
    | Readonly<{ kind: 'stopped' }>
  )

/**
 * Plays the shards at once, each given a signal shared by its siblings. A shard that fails as a
 * whole (its launch rejected, or its run's problem: a crash, a cap, a hang) aborts that signal, so
 * its siblings leave their queue or are stopped; a failing assertion is a verdict and stops none.
 * Waits for every shard to end, its cleanup and all, then says how each ended, or throws `signal`'s
 * reason when the run itself was cancelled.
 * @param shards - The shards.
 * @param signal - Cancels it.
 * @param play - The play.
 * @returns What it gives.
 */
export async function settleShards<S, T extends Readonly<{ run: GutRun }>>(
  shards: readonly S[],
  signal: AbortSignal,
  play: (shard: S, index: number, signal: AbortSignal) => Promise<T>,
): Promise<ShardEnd<S, T>[]> {
  const failed = new AbortController()
  const shared = AbortSignal.any([signal, failed.signal])
  const ends = await Promise.all(
    shards.map(async (shard, index): Promise<ShardEnd<S, T>> => {
      try {
        const value = await play(shard, index, shared)
        if (value.run.problem !== undefined) failed.abort(new Error(`shard ${index + 1} failed`))
        return { shard, kind: 'played', value }
      } catch (error) {
        if (shared.aborted) return { shard, kind: 'stopped' }
        failed.abort(new Error(`shard ${index + 1} failed`))
        return { shard, kind: 'failed', error }
      }
    }),
  )
  signal.throwIfAborted()
  return ends
}

/** One shard's run: its files, how GUT played them, and whether a sibling's failure stopped it. */
export type ShardRun = Readonly<{ tests: readonly string[]; run: GutRun; stopped?: boolean }>

/** Where the merged run's log and report are, its seconds, and its log's grep lines. */
export type MergedOutputs = Readonly<{
  log: string
  junit: string
  seconds: number
  lines?: GutRun['lines']
}>

/**
 * A shard's name in a merged message: `shard 2 of 4 (51 files)`.
 * @param index - The index.
 * @param count - The count.
 * @param files - The files.
 * @returns A shard's name in a merged message.
 */
export const shardName = (index: number, count: number, files: number): string =>
  `shard ${index + 1} of ${count} (${files} files)`

/**
 * The shards' texts that are set, each under its shard's name, joined by `join`.
 * @param shards - The shards.
 * @param pick - The pick.
 * @param join - The join.
 * @returns The shards' texts that are set, each under its shard's name, joined by `join`.
 */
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
 * order, each shard's problem under its name (a hang, leak at exit, exit no failure explains or
 * launch rejected in any fails the whole) followed by the shards that failure stopped, the first
 * failing exit, and the merged log and report.
 * @param order - The order.
 * @param shards - The shards.
 * @param outputs - The outputs.
 * @returns The shards' runs as one, as a single process's would read.
 */
export function mergeRuns(
  order: readonly string[],
  shards: readonly ShardRun[],
  outputs: MergedOutputs,
): GutRun {
  const verdicts = new Map(shards.flatMap(({ run }) => run.results.map((r) => [r.test, r])))
  const kept = shards.flatMap(({ run }) => (run.kept === undefined ? [] : [run.kept]))
  const stopped = shards.flatMap(({ tests, stopped: was }, i) =>
    was === true ? [shardName(i, shards.length, tests.length)] : [],
  )
  const parts = [
    named(shards, (run) => run.problem, '; '),
    stopped.length === 0 ? undefined : `stopped when it failed: ${stopped.join(', ')}`,
  ].filter((part) => part !== undefined)
  const problem = parts.length === 0 ? undefined : parts.join('; ')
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
