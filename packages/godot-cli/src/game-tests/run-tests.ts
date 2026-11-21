// test's run: the tests it found, narrowed by a reach, and their play through GUT.

import { config } from '../core/config.ts'
import type { Context } from '../core/operations.ts'
import { inEngineProject, ensureImportCache } from '../engine/godot.ts'
import { runConfiguredTests } from './command.ts'
import { playTests } from './play.ts'
import { reachNote, type TestReach } from './reach.ts'
import { testLimit } from './run.ts'
import { scratchWritten, testScratch } from './scratch.ts'
import { selectTests } from './select.ts'

/**
 * Runs the named tests, or every one, through GUT; `select` narrows every one to those a change
 * reaches, and the result's note says how many ran and why.
 */
export async function runTests(
  ctx: Context,
  names: readonly string[],
  select?: (tests: readonly string[]) => TestReach,
  grep?: RegExp,
): Promise<unknown> {
  const policy = config(ctx.ws).tests
  const command = policy.command
  if (command) {
    // The configured runner reads the names itself.
    const importCache = await ensureImportCache(ctx)
    return inEngineProject(ctx, 'tests_project', async (project) => {
      const scratch = testScratch(ctx, project)
      return {
        log: await runConfiguredTests(ctx, project, command, names),
        passed: true,
        ...scratchWritten(scratch),
        ...(importCache ? { importCache } : {}),
      }
    })
  }
  const every = selectTests(ctx, names)
  if (every.length === 0)
    return { skipped: true, reason: `No ${policy.suffix} GUT tests under ${policy.directory}/.` }
  const reach = select === undefined ? undefined : select(every)
  const tests = reach?.tests ?? every
  const note = reach === undefined ? undefined : reachNote(reach, every.length)
  if (tests.length === 0) return { passed: 0, note }
  return playTests(ctx, tests, { note, grep })
}

/** The caps a play of `count` tests runs under: the whole run's seconds, and each test function's. */
export const playCaps = (ctx: Context, count: number): { limit: number; testBudget: number } => ({
  limit: testLimit(count, ctx.env),
  testBudget: config(ctx.ws).tests.testBudget,
})
