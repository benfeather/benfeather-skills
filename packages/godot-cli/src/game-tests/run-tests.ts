// test's run: the tests it found, narrowed by a reach, and their play through GUT.

import { config } from '../core/config.ts'
import { localPath } from '../core/context.ts'
import { type Context, jobOf } from '../core/operations.ts'
import { inEngineProject, ensureImportCache } from '../engine/godot.ts'
import { runConfiguredTests } from './command.ts'
import { reachNote, type TestReach } from './reach.ts'
import { passLines, testsFailed } from './report.ts'
import { requireGut, runGut, testLimit } from './run.ts'
import { selectTests } from './select.ts'

/**
 * Runs the named tests, or every one, through GUT; `select` narrows every one to those a change
 * reaches, and the result's note says how many ran and why.
 */
export async function runTests(
  ctx: Context,
  names: readonly string[],
  select?: (tests: readonly string[]) => TestReach,
): Promise<unknown> {
  const policy = config(ctx.ws).tests
  const command = policy.command
  if (command) {
    // The configured runner reads the names itself.
    const importCache = await ensureImportCache(ctx)
    return inEngineProject(ctx, 'tests_project', async (project) => ({
      log: await runConfiguredTests(ctx, project, command, names),
      passed: true,
      ...(importCache ? { importCache } : {}),
    }))
  }
  const every = selectTests(ctx, names)
  if (every.length === 0)
    return { skipped: true, reason: `No ${policy.suffix} GUT tests under ${policy.directory}/.` }
  const reach = select === undefined ? undefined : select(every)
  const tests = reach?.tests ?? every
  const note = reach === undefined ? undefined : reachNote(reach, every.length)
  if (tests.length === 0) return { passed: 0, note }
  return playTests(ctx, tests, note)
}

/** The caps a play of `count` tests runs under: the whole run's seconds, and each test function's. */
export const playCaps = (ctx: Context, count: number): { limit: number; testBudget: number } => ({
  limit: testLimit(count, ctx.env),
  testBudget: config(ctx.ws).tests.testBudget,
})

/**
 * Plays the tests, by path, in one GUT run on a private engine project; `note` says how they were
 * picked, in the result or the failure.
 *
 * @throws ToolError TESTS_FAILED naming each failed test, or GUT's and the engine's own.
 */
export async function playTests(
  ctx: Context,
  tests: readonly string[],
  note?: string,
): Promise<Record<string, unknown>> {
  requireGut(ctx)
  for (const test of tests) localPath(ctx.ws, test, true)
  const importCache = await ensureImportCache(ctx)
  const cache = importCache ? { importCache } : {}
  return inEngineProject(ctx, 'tests_project', async (project) => {
    const gut = await runGut(ctx, project, tests, {
      log: jobOf(ctx).log('gut'),
      limit: testLimit(tests.length, ctx.env),
    })
    if (gut.problem !== undefined || gut.results.some((r) => !r.ok))
      throw testsFailed(gut, importCache, note)
    return {
      passed: gut.results.length,
      ...(note === undefined ? {} : { note }),
      tests: passLines(gut),
      seconds: gut.seconds,
      log: gut.log,
      junit: gut.junit,
      ...cache,
    }
  })
}
