import { ToolError, withGpu, run, requireSuccess, type ProcessResult, withSlots } from 'dev-runtime'
import { z } from 'zod'

import { config } from '../core/config.ts'
import { localPath } from '../core/context.ts'
import { engineMemory, godotPool } from '../core/engine-limits.ts'
import { engineLogArgs, privateCommand } from '../core/environment.ts'
import { define, type Context, jobOf } from '../core/operations.ts'
import { ensureImportCache } from './godot.ts'
import { vulkanPinning } from './visuals.ts'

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

/** One shard's engine run, in a slot of the machine's Godot pool. */
function sweepShard(
  ctx: Context,
  script: string,
  { start, n, forward }: Readonly<{ start: number; n: number; forward: readonly string[] }>,
): Promise<ProcessResult> {
  const log = jobOf(ctx).log(`shard_${start}`)
  const memory = engineMemory(ctx.ws)
  return withSlots(ctx.ws, 1, { ...ctx, pool: godotPool(ctx.ws) }, (env) => {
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
        ...(memory ? { memory } : {}),
      },
    )
  })
}

define({
  name: 'seed sweep',
  aliases: ['sweep'],
  description:
    "Run a seed sweep script over a range of seeds in parallel, network-isolated shards, and fail on any failed seed or engine error. Each shard takes a slot of the machine's Godot pool, so shards past the free slots wait.",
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
    const tasks = shardRanges(input.first, input.count, input.shards).map(([start, n]) =>
      sweepShard(ctx, script, { start, n, forward: input.forward }),
    )
    const results = await Promise.all(tasks)
    for (const result of results) {
      requireSuccess(result)
      if (/Seed \d+: FAILED|ERROR:/u.test(result.output))
        throw new ToolError('SWEEP_FAILED', 'Sweep logged failures.', results)
    }
    return results.map((r) => ({ log: r.log, summaries: r.output.match(/^Sweep: .*$/gmu) }))
  },
})

define({
  name: 'network run',
  description:
    "Run a command in a private network namespace with loopback up, so a Godot run in it binds none of the editor's or other agents' ports; the command follows --. It takes one slot of the machine's Godot pool and, with --mode gpu, first the machine's GPU lease, which one run holds at a time across every checkout and repository, so frame times are never taken while another job draws: it waits its turn and says which job holds it. A godot-dev launch inside it inherits both rather than taking them again.",
  schema: z
    .object({
      forward: z
        .array(z.string())
        .min(1)
        .describe('The command and its arguments, given after --.'),
      timeout: z.coerce
        .number()
        .positive()
        .default(300)
        .describe('Seconds before the command is stopped; default 300.'),
    })
    .strict(),
  job: true,
  dev: true,
  handler: async (ctx, input) =>
    requireSuccess(
      await withSlots(ctx.ws, 1, { ...ctx, pool: godotPool(ctx.ws) }, (env) =>
        run(privateCommand(input.forward), {
          cwd: ctx.ws.root,
          env: { ...env, ...config(ctx.ws).engine.environment, GODOT_MCP_RUNTIME: '0' },
          signal: ctx.signal,
          timeoutMs: input.timeout * 1000,
          log: jobOf(ctx).log('network_command'),
        }),
      ),
    ),
})
define({
  name: 'render run',
  description:
    "Run a command on a private virtual display, so a Godot copy can draw and save screenshots without the human's screen; the command follows --. An engine run inside it draws on its display unless given render. It takes one slot of the machine's Godot pool and, with --mode gpu, first the machine's GPU lease, which one run holds at a time across every checkout and repository, so frame times are never taken while another job draws: it waits its turn and says which job holds it. A godot-dev launch inside it inherits both rather than taking them again.",
  schema: z
    .object({
      forward: z
        .array(z.string())
        .min(1)
        .describe('The command and its arguments, given after --.'),
      mode: z
        .enum(['software', 'gpu'])
        .default('software')
        .describe(
          `software: Vulkan on the CPU; gpu: the graphics card, for heavy scenes and timings, holding the GPU lease. Default software. ${vulkanPinning}`,
        ),
      timeout: z.coerce
        .number()
        .positive()
        .default(600)
        .describe('Seconds before the command is stopped; default 600.'),
    })
    .strict(),
  job: true,
  dev: true,
  handler: async (ctx, input) => {
    const { withDisplay } = await import('./visuals.ts')
    const { markProvidedDisplay } = await import('./provided-display.ts')
    return withGpu(ctx.ws, input.mode, ctx, (gpuEnv) =>
      withSlots(
        ctx.ws,
        1,
        { env: gpuEnv, signal: ctx.signal, pool: godotPool(ctx.ws) },
        (slotEnv) =>
          withDisplay(input.mode, slotEnv, ctx.signal, async (env) =>
            requireSuccess(
              await run(input.forward, {
                cwd: ctx.ws.root,
                env: markProvidedDisplay(env),
                signal: ctx.signal,
                timeoutMs: input.timeout * 1000,
                log: jobOf(ctx).log('capture'),
              }),
            ),
          ),
      ),
    )
  },
})
