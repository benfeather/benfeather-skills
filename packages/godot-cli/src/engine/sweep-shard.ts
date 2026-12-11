import type { ProcessResult } from '@benfeather-skills/engine-runtime'

import { engine } from '../core/environment.ts'
import { type Context, jobOf } from '../core/operations.ts'
import { engineRunStop } from './run-verdict.ts'

/**
 * One shard's engine run, admitted as one headless engine (engine), stopped at its first SCRIPT
 * ERROR: a -s script that errors before its quit() never exits.
 * @param ctx - The operation's context.
 * @param script - The script.
 * @param options - Its options.
 * @param options.start - The start.
 * @param options.n - How many.
 * @param options.forward - The forward.
 * @returns One shard's engine run, admitted as one headless engine.
 */
export function sweepShard(
  ctx: Context,
  script: string,
  { start, n, forward }: Readonly<{ start: number; n: number; forward: readonly string[] }>,
): Promise<ProcessResult> {
  const log = jobOf(ctx).log(`shard_${start}`)
  return engine(
    ctx,
    [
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
    {
      timeoutMs: 3600000,
      log,
      maxOutput: 2000000,
      failPattern: engineRunStop(false),
    },
  )
}
