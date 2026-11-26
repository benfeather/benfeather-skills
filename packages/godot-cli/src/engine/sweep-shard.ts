import { run, type ProcessResult } from 'dev-runtime'

import { config } from '../core/config.ts'
import { engineMemory, withEngineSlots } from '../core/engine-limits.ts'
import { engineLogArgs, privateCommand } from '../core/environment.ts'
import { type Context, jobOf } from '../core/operations.ts'
import { engineRunStop } from './run-verdict.ts'

/**
 * One shard's engine run, in a slot of the machine's Godot pool, stopped at its first SCRIPT ERROR:
 * a -s script that errors before its quit() never exits.
 */
export function sweepShard(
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
