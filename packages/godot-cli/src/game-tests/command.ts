import { admit, runAdmitted } from '@benfeather-skills/engine-runtime'

import { config, helperRoot } from '../core/config.ts'
import { holderName, insideOf } from '../core/engine-admission.ts'
import { assertEngine } from '../core/engine-errors.ts'
import { engineClaims } from '../core/engine-limits.ts'
import { privateCommand } from '../core/environment.ts'
import { type Context, jobOf } from '../core/operations.ts'

/**
 * Runs the configured tests.command on the private project in place of GUT, as one engine: its log,
 * and its admission's note (a claim that took the whole budget), if any.
 * @param ctx - The operation's context.
 * @param project - The project.
 * @param command - The command.
 * @param names - The names.
 * @returns What it gives.
 */
export async function runConfiguredTests(
  ctx: Context,
  project: string,
  command: readonly string[],
  names: readonly string[],
): Promise<Readonly<{ log: string | null; note?: string }>> {
  const argv = command.flatMap((part) =>
    part === '{names}'
      ? names
      : [part.replaceAll('{project}', project).replaceAll('{toolkit}', helperRoot)],
  )
  const run = {
    operation: holderName(ctx, 'test'),
    engines: engineClaims(ctx.ws),
    inside: insideOf(ctx),
  } as const
  const result = await admit(ctx.ws, run, (held) =>
    runAdmitted(held, argv, {
      cwd: project,
      env: { ...config(ctx.ws).engine.environment, GODOT_MCP_RUNTIME: '0' },
      signal: ctx.signal,
      log: jobOf(ctx).log('test_runner'),
      timeoutMs: 120000,
      wrap: privateCommand,
    }),
  )
  assertEngine(result, 'Configured test runner', config(ctx.ws).engine.knownErrors)
  return { log: result.log, ...(result.note === undefined ? {} : { note: result.note }) }
}
