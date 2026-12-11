// test's run: the tests it found, narrowed by a reach, and their play through GUT.

import type { Selection } from '../change/select.ts'
import { config } from '../core/config.ts'
import type { Context } from '../core/operations.ts'
import { inEngineProject, ensureImportCache } from '../engine/godot.ts'
import { requireVerdict, verdictData } from '../verdict/verdict.ts'
import { runConfiguredTests } from './command.ts'
import { playTests } from './play.ts'
import { type GutPick, testLimit } from './run.ts'
import { scratchWritten, testScratch } from './scratch.ts'
import { selectTests } from './select.ts'

/**
 * Runs the named tests, or every one, through GUT; a selection by change narrows every one to those
 * it names, `pick.testFunction` to those declaring a function whose name contains it, and the
 * result's note says how many ran and why.
 * @param ctx - The operation's context.
 * @param names - The names.
 * @param selection - The selection.
 * @param pick - The pick.
 * @returns What it gives.
 */
export async function runTests(
  ctx: Context,
  names: readonly string[],
  selection?: Selection<string>,
  pick: GutPick = {},
): Promise<unknown> {
  const policy = config(ctx.ws).tests
  const command = policy.command
  if (command) {
    // The configured runner reads the names itself, and its exit is its one verdict.
    const importCache = await ensureImportCache(ctx)
    return inEngineProject(ctx, 'tests_project', async (project) => {
      const scratch = testScratch(ctx, project)
      const { log, note } = await runConfiguredTests(ctx, project, command, names)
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
  const every = selectTests(ctx, names)
  const none = `no ${policy.suffix} GUT tests under ${policy.directory}/`
  // A selection by change that reaches none stands; a run of every test in a project with none fails.
  const refusal = {
    note: `There are ${none}: write one there (a system's logic gets a GUT test), or run the scenarios that cover the change (scenario affected).`,
  }
  if (selection === undefined) {
    if (every.length === 0) requireVerdict({ noun: 'test', cases: [] }, 'NO_TESTS', refusal)
    return playTests(ctx, every, pick)
  }
  const note = `ran ${selection.line}`
  if (selection.names.length > 0) return playTests(ctx, selection.names, { note, ...pick })
  const nothingToRun = every.length === 0 ? none : selection.line
  const verdict = requireVerdict({ noun: 'test', cases: [], nothingToRun }, 'NO_TESTS', refusal)
  return { ...verdictData(verdict, []), note }
}

/**
 * The caps a play of `count` tests runs under: the whole run's seconds, and each test function's.
 * @param ctx - The operation's context.
 * @param count - The count.
 * @returns The caps a play of `count` tests runs under.
 */
export const playCaps = (ctx: Context, count: number): { limit: number; testBudget: number } => ({
  limit: testLimit(count, ctx.env),
  testBudget: config(ctx.ws).tests.testBudget,
})
