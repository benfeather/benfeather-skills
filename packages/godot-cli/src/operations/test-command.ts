import { config, helperRoot } from '../core/config.ts'
import { privateCommand } from '../core/environment.ts'
import { engineMemory } from '../core/memory.ts'
import { type Context, jobOf } from '../core/operations.ts'
import { run } from '../core/process.ts'
import { withSlots } from '../core/slots.ts'
import { assertEngine } from './godot.ts'

/** Runs the configured tests.command on the private project in place of GUT. */
export async function runConfiguredTests(
  ctx: Context,
  project: string,
  command: readonly string[],
  names: readonly string[],
): Promise<string | null> {
  const argv = command.flatMap((part) =>
    part === '{names}'
      ? names
      : [part.replaceAll('{project}', project).replaceAll('{toolkit}', helperRoot)],
  )
  const memory = engineMemory(ctx.ws)
  const result = await withSlots(ctx.ws, 1, ctx, (env) => {
    const runEnv = { ...env, ...config(ctx.ws).engine.environment, GODOT_MCP_RUNTIME: '0' }
    return run(privateCommand(argv, memory, runEnv), {
      cwd: project,
      env: runEnv,
      signal: ctx.signal,
      ...(memory ? { memory } : {}),
      log: jobOf(ctx).log('test_runner'),
      timeoutMs: 120000,
    })
  })
  assertEngine(result, 'Configured test runner')
  return result.log
}
