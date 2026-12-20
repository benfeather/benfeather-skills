import { ToolError } from '@benfeather-skills/engine-runtime'
import { z } from 'zod'

import { config } from '../core/config.ts'
import { localPath } from '../core/context.ts'
import { define, type Context } from '../core/operations.ts'
import { requireVerdict, verdictData } from '../verdict/verdict.ts'
import { ensureImportCache } from './godot.ts'
import { sweepShard } from './sweep-shard.ts'
import { sweepCases } from './sweep-verdict.ts'

/**
 * The sweep script: the one given, or the profile's.
 * @param ctx - The operation's context.
 * @param given - What was given.
 * @returns The sweep script.
 */
function sweepScript(ctx: Context, given: string | undefined): string {
  const script = given ?? config(ctx.ws).sweep?.script
  if (script === undefined || script === '')
    throw new ToolError('FEATURE_NOT_CONFIGURED', 'Pass --script or configure sweep.script.')
  return script
}

/**
 * Each shard's first seed and how many seeds it runs.
 * @param first - The first.
 * @param count - The count.
 * @param shards - The shards.
 * @returns Each shard's first seed and how many seeds it runs.
 */
function shardRanges(first: number, count: number, shards: number): [number, number][] {
  const size = Math.ceil(count / shards)
  const ranges: [number, number][] = []
  for (let start = first; start < first + count; start += size)
    ranges.push([start, Math.min(size, first + count - start)])
  return ranges
}

/**
 * The command that sweeps one seed alone, with the same script and arguments.
 * @param script - The script.
 * @param forward - The forward.
 * @returns The command that sweeps one seed alone, with the same script and arguments.
 */
function seedReplay(script: string, forward: readonly string[]): (seed: number) => string {
  const after = forward.length === 0 ? '' : ` -- ${forward.join(' ')}`
  return (seed) => `godot-cli seed sweep ${seed} 1 --script ${script}${after}`
}

/** What a sweep that stood returns, as its text reads it. */
const sweepData = z.object({
  verdict: z.object({ line: z.string() }),
  shards: z.array(
    z.object({ log: z.string().nullable(), summaries: z.array(z.string()).nullable() }),
  ),
})

/**
 * A sweep that stood: its tally line, then each shard's log and summary lines.
 * @param data - The data.
 * @returns A sweep that stood.
 */
function sweepText(data: unknown): string {
  const { verdict, shards } = sweepData.parse(data)
  return [
    verdict.line,
    ...shards.flatMap((shard) => [`log: ${shard.log ?? 'none'}`].concat(shard.summaries ?? [])),
  ].join('\n')
}

define({
  name: 'seed sweep',
  description:
    "Run a seed sweep script over a range of seeds in parallel, network-isolated shards, each seed a case of the sweep's verdict. The script reports each seed it ran as a line, Seed N: ok or Seed N: FAILED <why>, or logs only its failed seeds and a summary line starting Sweep: (a shard with that summary and no failure passed every seed it was given; one that logs neither fails as not reported); an engine or script error fails the seed it logged before (else the first its shard left unreported), naming the script line under it, as does a shard's nonzero exit or timeout with no seed failed; one that comes after its shard reported every seed fails the sweep as that shard's own problem, named beside the seed count rather than counted as a seed (8 of 8 seeds passed; FAIL exit of seeds 0-7: exit 1). A sweep fails on any failed seed, and on fewer seeds reported than it was given, as from a shard that exits 0 without reporting them. A failure lists the first 10 failed seeds, each with its shard's log and the command that replays it alone. A shard stops at its first SCRIPT ERROR, as a script that errors before its quit() never exits; the other shards run on. Each shard takes a slot of the machine's Godot pool, so shards past the free slots wait.",
  schema: z
    .object({
      first: z.coerce.number().int().nonnegative().describe('The first seed.'),
      count: z.coerce.number().int().positive().describe('How many seeds, from the first.'),
      shards: z.coerce
        .number()
        .int()
        .positive()
        .default(4)
        .describe('How many engine runs share the range; default 4.'),
      script: z
        .string()
        .optional()
        .describe("The sweep's -s script; default the profile's sweep.script."),
      forward: z
        .array(z.string())
        .default([])
        .describe(
          "The script's own arguments after the seeds (as --size 0), given after --; each shard gets them all.",
        ),
    })
    .strict(),
  positional: ['first', 'count'],
  job: true,
  needs: { memory: true },
  dev: true,
  exclusive: true,
  handler: async (ctx, input) => {
    const script = sweepScript(ctx, input.script)
    localPath(ctx.ws, script, true)
    await ensureImportCache(ctx)
    const shards = await Promise.all(
      shardRanges(input.first, input.count, input.shards).map(async ([start, n]) => ({
        start,
        n,
        result: await sweepShard(ctx, script, { start, n, forward: input.forward }),
      })),
    )
    const cases = sweepCases(shards, {
      replay: seedReplay(script, input.forward),
      knownErrors: config(ctx.ws).engine.knownErrors,
    })
    // A shard's admission note (a claim that took the whole budget), said once however many gave it.
    const notes = [...new Set(shards.flatMap(({ result }) => result.note ?? []))]
    const note = notes.length === 0 ? {} : { note: notes.join(' ') }
    const verdict = requireVerdict(
      { noun: 'seed', cases, expected: input.count },
      'SWEEP_FAILED',
      note,
    )
    return {
      ...verdictData(verdict, cases),
      ...note,
      shards: shards.map(({ result }) => ({
        log: result.log,
        summaries: result.output.match(/^Sweep: .*$/gmu),
      })),
    }
  },
  text: sweepText,
})
