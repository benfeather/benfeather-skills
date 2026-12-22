import { admit, runAdmitted } from '@benfeather-skills/engine-runtime'

import { config, helperRoot } from '../core/config.ts'
import { holderName, insideOf } from '../core/engine-admission.ts'
import { assertEngine } from '../core/engine-errors.ts'
import { engineClaims } from '../core/engine-limits.ts'
import { privateCommand } from '../core/environment.ts'
import { type Context, jobOf } from '../core/operations.ts'
import { ensureImportCache, inEngineProject } from '../engine/godot.ts'
import { requireVerdict, verdictData } from '../verdict/verdict.ts'
import { scratchWritten, testScratch } from './scratch.ts'

/**
 * Runs the configured tests.command on the private project in place of GUT, as one engine: its log,
 * and its admission's note (a claim that took the whole budget), if any.
 * @param ctx - The operation's context.
 * @param project - The project.
 * @param command - The command.
 * @param names - The names.
 * @returns What it gives.
 */
async function launchCommand(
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

/**
 * The configured tests.command's run on a private project: it reads the names itself, and its exit
 * is its one verdict.
 * @param ctx - The operation's context.
 * @param command - The command.
 * @param names - The names.
 * @returns What it gives.
 */
export async function runConfiguredTests(
  ctx: Context,
  command: readonly string[],
  names: readonly string[],
): Promise<Record<string, unknown>> {
  const importCache = await ensureImportCache(ctx)
  return inEngineProject(ctx, 'tests_project', async (project) => {
    const scratch = testScratch(ctx, project)
    const { log, note } = await launchCommand(ctx, project, command, names)
    const cases = [{ name: 'tests.command', ok: true }]
    return {
      ...verdictData(requireVerdict({ noun: 'test', cases }, 'TESTS_FAILED'), cases),
      log,
      ...(note === undefined ? {} : { note }),
      ...scratchWritten(scratch),
      ...(importCache ? { importCache } : {}),
    }
  })
}
