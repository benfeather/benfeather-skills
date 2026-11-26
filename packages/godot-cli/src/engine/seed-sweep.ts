import { ToolError, run, type ProcessResult } from 'dev-runtime'
import { z } from 'zod'

import { config } from '../core/config.ts'
import { localPath } from '../core/context.ts'
import { engineMemory, withEngineSlots } from '../core/engine-limits.ts'
import { engineLogArgs, privateCommand } from '../core/environment.ts'
import { define, type Context, jobOf } from '../core/operations.ts'
import { verdictLine } from '../verdict/verdict-line.ts'
import { requireVerdict, verdictData } from '../verdict/verdict.ts'
import { ensureImportCache } from './godot.ts'
import { engineRunStop } from './run-verdict.ts'
import { sweepCases } from './sweep-verdict.ts'

/** The sweep script: the one given, or the profile's. */
function sweepScript(ctx: Context, given: string | undefined): string {
  const script = given ?? config(ctx.ws).sweep?.script
  if (script === undefined || script === '')
    throw new ToolError('FEATURE_NOT_CONFIGURED', 'Pass --script or configure sweep.script.')
  return script
}

/** Each shard's first seed and how many seeds it runs. */
function shardRanges(first: number, count: number, shards: number): [number, number][] {
  const size = Math.ceil(count / shards)
  const ranges: [number, number][] = []
  for (let start = first; start < first + count; start += size)
    ranges.push([start, Math.min(size, first + count - start)])
  return ranges
}

/**
 * One shard's engine run, in a slot of the machine's Godot pool, stopped at its first SCRIPT ERROR:
 * a -s script that errors before its quit() never exits.
 */
function sweepShard(
  ctx: Context,
  script: string,
  { start, n, forward }: Readonly<{ start: number; n: number; forward: readonly string[] }>,
): Promise<ProcessResult> {
  const log = jobOf(ctx).log(`shard_${start}`)
  const memory = engineMemory(ctx.ws)
  return withEngineSlots(ctx.ws, 1, { ...ctx, memory }, (env) => {
    const runEnv = { ...env, ...config(ctx.ws).engine.environment, GODOT_MCP_RUNTIME: '0' }
    return run(
      privateCommand(
        [
          ctx.env['GODOT'] ?? config(ctx.ws).engine.executable,
          ...engineLogArgs(ctx.ws, log),
          '--headless',
          '--path',
          ctx.ws.root,
          '-s',
          `res://${script}`,
          '--',
          String(start),
          String(n),
          ...forward,
        ],
        memory,
        runEnv,
      ),
      {
        cwd: ctx.ws.root,
        env: runEnv,
        signal: ctx.signal,
        timeoutMs: 3600000,
        log,
        maxOutput: 2000000,
        failPattern: engineRunStop(false),
        ...(memory ? { memory } : {}),
      },
    )
  })
}

/** The command that sweeps one seed alone, with the same script and arguments. */
function seedReplay(script: string, forward: readonly string[]): (seed: number) => string {
  const after = forward.length === 0 ? '' : ` -- ${forward.join(' ')}`
  return (seed) => `godot-dev seed sweep ${seed} 1 --script ${script}${after}`
}

/** A sweep that stood: its tally line, then each shard's log and summary lines. */
function sweepText(data: unknown): string {
  const { verdict, shards } = data as {
    verdict: { line: string }
    shards: readonly { log: string | null; summaries: readonly string[] | null }[]
  }
  return [
    verdict.line,
    ...shards.flatMap((shard) => [`log: ${shard.log ?? 'none'}`, ...(shard.summaries ?? [])]),
  ].join('\n')
}

define({
  name: 'seed sweep',
  aliases: ['sweep'],
  description:
    "Run a seed sweep script over a range of seeds in parallel, network-isolated shards, each seed a case of the sweep's verdict. The script reports each seed it ran as a line, Seed N: ok or Seed N: FAILED <why>; an engine or script error fails the seed it logged before (else the first its shard left unreported), naming the script line under it, as does a shard's nonzero exit or timeout with no seed failed. A sweep fails on any failed seed, and on fewer seeds reported than it was given, as from a shard that exits 0 without reporting them. A failure lists the first 10 failed seeds, each with its shard's log and the command that replays it alone. A shard stops at its first SCRIPT ERROR, as a script that errors before its quit() never exits; the other shards run on. Each shard takes a slot of the machine's Godot pool, so shards past the free slots wait.",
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
    const cases = sweepCases(shards, seedReplay(script, input.forward))
    const verdict = requireVerdict({ noun: 'seed', cases, expected: input.count }, 'SWEEP_FAILED')
    return {
      ...verdictData(verdict, cases),
      shards: shards.map(({ result }) => ({
        log: result.log,
        summaries: result.output.match(/^Sweep: .*$/gmu),
      })),
    }
  },
  tally: verdictLine,
  text: sweepText,
})
