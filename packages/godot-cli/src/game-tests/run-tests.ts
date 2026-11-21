// test's run: the tests it found, narrowed by a reach, and their play through GUT.

import { existsSync, mkdirSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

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

/**
 * The job's scratch folder, which a test reaches as res://.tmp/: the private project leaves out the
 * checkout's .tmp/, and a folder of its own would go with it at the run's end, so its .tmp is a
 * link to scratch/ in the job, kept with the job's logs. Godot's filesystem scan passes over it, as
 * it does the checkout's .tmp/.
 */
function testScratch(ctx: Context, project: string): string {
  const scratch = join(jobOf(ctx).directory, 'scratch')
  mkdirSync(scratch, { recursive: true })
  writeFileSync(join(scratch, '.gdignore'), '')
  const link = join(project, '.tmp')
  if (!existsSync(link)) symlinkSync(scratch, link)
  return scratch
}

/** The scratch folder, for the result, when a test wrote to it. */
function scratchWritten(scratch: string): { scratch?: string } {
  return readdirSync(scratch).some((entry) => entry !== '.gdignore') ? { scratch } : {}
}

/**
 * Plays the tests, by path, in one GUT run on a private engine project; `note` says how they were
 * picked, in the result or the failure, and `grep` picks the log lines they return. A test may
 * write scratch under res://.tmp/, which stays in the job (testScratch).
 *
 * @throws ToolError TESTS_FAILED naming each failed test, or GUT's and the engine's own.
 */
export async function playTests(
  ctx: Context,
  tests: readonly string[],
  { note, grep }: Readonly<{ note?: string | undefined; grep?: RegExp | undefined }> = {},
): Promise<Record<string, unknown>> {
  requireGut(ctx)
  for (const test of tests) localPath(ctx.ws, test, true)
  const importCache = await ensureImportCache(ctx)
  const cache = importCache ? { importCache } : {}
  return inEngineProject(ctx, 'tests_project', async (project) => {
    const scratch = testScratch(ctx, project)
    const gut = await runGut(ctx, project, tests, {
      log: jobOf(ctx).log('gut'),
      limit: testLimit(tests.length, ctx.env),
      ...(grep === undefined ? {} : { grep }),
    })
    if (gut.problem !== undefined || gut.results.some((r) => !r.ok))
      throw testsFailed(gut, importCache, {
        ...(note === undefined ? {} : { note }),
        ...(grep === undefined ? {} : { grep }),
        ...scratchWritten(scratch),
      })
    return {
      passed: gut.results.length,
      ...(note === undefined ? {} : { note }),
      tests: passLines(gut),
      ...gut.lines,
      ...scratchWritten(scratch),
      seconds: gut.seconds,
      log: gut.log,
      junit: gut.junit,
      ...cache,
    }
  })
}
