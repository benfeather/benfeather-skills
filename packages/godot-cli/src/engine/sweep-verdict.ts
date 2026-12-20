import { fullOutput, type ProcessResult } from '@benfeather-skills/engine-runtime'

import { withoutKnownErrors, type KnownErrors } from '../core/known-errors.ts'
import type { Case } from '../verdict/case.ts'

/** A finished sweep shard: its first seed, how many seeds it was given, and its engine run. */
export type SweepShard = Readonly<{ start: number; n: number; result: ProcessResult }>

// A seed's report, as a sweep script logs it: `Seed 7: ok`, or `Seed 7: FAILED <why>`.
const seedLine = /^Seed (\d+): (.*)$/u
// A shard's own summary, which a script that reports no seed lines still logs: `Sweep: 8 seeds ok`.
const summaryLine = /^Sweep: /mu
// An engine or script error.
const errorLine = /ERROR:/u

/**
 * An error line, with the script location Godot logs under it, the line after it.
 * @param line - The line.
 * @param next - The next.
 * @returns An error line, with the script location Godot logs under it, the line after it.
 */
function withLocation(line: string, next: string | undefined): string {
  const location = next?.trim() ?? ''
  return location.startsWith('at:') ? `${line.trim()} ${location}` : line.trim()
}

/** A seed a shard reported, or one a fault it logged is charged to: failed when it has a point. */
type SeedReport = Readonly<{ seed: number; point: string | undefined }>

/**
 * The seeds a shard's output reports, in order, each failed by its own FAILED status or by the
 * first error logged since the seed before it; and the error logged after its last seed, if any.
 * @param output - The output.
 * @returns The seeds a shard's output reports, in order.
 */
function reportedSeeds(output: string): { reports: SeedReport[]; after?: string } {
  const lines = output.split('\n')
  const reports: SeedReport[] = []
  let pending: string | undefined
  for (const [index, line] of lines.entries()) {
    const seed = seedLine.exec(line.trim())
    if (seed !== null) {
      const status = seed[0].slice(seed[0].indexOf(': ') + 2)
      reports.push({ seed: Number(seed[1]), point: status.startsWith('FAILED') ? status : pending })
      pending = undefined
    } else if (pending === undefined && errorLine.test(line))
      pending = withLocation(line, lines[index + 1])
  }
  return pending === undefined ? { reports } : { reports, after: pending }
}

/**
 * How a shard's process ended badly: a timeout or a nonzero exit, else undefined.
 * @param result - The result.
 * @returns How a shard's process ended badly.
 */
function exitFault(result: ProcessResult): string | undefined {
  if (result.timedOut) return 'timed out'
  return result.exitCode === 0 ? undefined : `exit ${result.exitCode}`
}

/**
 * One shard's seeds: each it reported, and a fault it tied to none (an error after its last seed,
 * or a bad exit with no seed failed) charged to the first seed it left unreported. A fault after
 * every seed reported is the shard's own, beside its seeds. A shard that logged no seed line, no
 * fault and a `Sweep:` summary passed all its seeds. Seeds it never reported otherwise are left to
 * the verdict's expected count.
 * @param shard - The shard.
 * @param knownErrors - The logged errors that fail no seed (engine.knownErrors).
 * @returns One shard's seeds.
 */
function shardSeeds(
  shard: SweepShard,
  knownErrors: KnownErrors,
): { seeds: readonly SeedReport[]; fault?: string } {
  const output = withoutKnownErrors(fullOutput(shard.result), knownErrors)
  const { reports, after } = reportedSeeds(output)
  const fault =
    after ?? (reports.some((r) => r.point !== undefined) ? undefined : exitFault(shard.result))
  const seeds = Array.from({ length: shard.n }, (_, i) => shard.start + i)
  // A script that logs only failed seeds and a summary passed every seed when it logged no failure.
  if (fault === undefined && reports.length === 0 && summaryLine.test(output))
    return { seeds: seeds.map((seed) => ({ seed, point: undefined })) }
  if (fault === undefined) return { seeds: reports }
  const reported = new Set(reports.map((r) => r.seed))
  const unreported = seeds.find((seed) => !reported.has(seed))
  return unreported === undefined
    ? { seeds: reports, fault }
    : { seeds: [...reports, { seed: unreported, point: fault }] }
}

/**
 * A shard's fault after every seed it reported: a run-wide problem, counted as no seed.
 * @param shard - The shard.
 * @param fault - The fault.
 * @returns A shard's fault after every seed it reported.
 */
function shardFault(shard: SweepShard, fault: string): Case {
  return {
    name: `exit of seeds ${shard.start}-${shard.start + shard.n - 1}`,
    ok: false,
    counted: false,
    failure: { point: fault, text: `log: ${shard.result.log ?? 'none'}` },
  }
}

/**
 * Every seed case of a sweep, in seed order: named `seed N`, failed with its point and its shard's
 * log, and replayed by `replay(seed)`; after a shard's seeds, the fault it showed once it had
 * reported them all, as an uncounted case.
 *
 * @param shards - Every shard of the sweep, in seed order
 * @param options - How to read and replay them
 * @param options.replay - The command that sweeps one seed alone
 * @param options.knownErrors - The logged errors that fail no seed (engine.knownErrors)
 * @returns Every seed case of a sweep, in seed order.
 */
export function sweepCases(
  shards: readonly SweepShard[],
  { replay, knownErrors }: Readonly<{ replay: (seed: number) => string; knownErrors: KnownErrors }>,
): Case[] {
  return shards.flatMap((shard) => {
    const { seeds, fault } = shardSeeds(shard, knownErrors)
    return [
      ...seeds.map(({ seed, point }): Case =>
        point === undefined
          ? { name: `seed ${seed}`, ok: true }
          : {
              name: `seed ${seed}`,
              ok: false,
              failure: { point, text: `log: ${shard.result.log ?? 'none'}` },
              replay: replay(seed),
            },
      ),
      ...(fault === undefined ? [] : [shardFault(shard, fault)]),
    ]
  })
}
