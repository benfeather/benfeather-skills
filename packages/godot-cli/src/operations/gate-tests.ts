import { z } from 'zod'

import { config } from '../core/config.ts'
import { localPath } from '../core/context.ts'
import { define, type Context, jobOf } from '../core/operations.ts'
import { inEngineProject, ensureImportCache } from './godot.ts'
import { runConfiguredTests } from './test-command.ts'
import { testSelection, type TestReach } from './test-reach.ts'
import { passLines, testsFailed, testTally } from './test-report.ts'
import { requireGut, runGut, testLimit } from './test-run.ts'
import { selectTests } from './test-select.ts'

/** How many of the tests a reach ran and why the rest didn't, with the changes no test loads. */
export function reachNote(reach: TestReach, every: number): string {
  const ran =
    reach.tests === undefined
      ? `ran all ${every} tests: ${reach.reason}`
      : `ran ${reach.tests.length} of ${every} tests: ${reach.reason}`
  const unreached = reach.unreached ?? []
  return unreached.length > 0 ? `${ran}; no test loads ${unreached.join(', ')}` : ran
}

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
  requireGut(ctx)
  for (const test of tests) localPath(ctx.ws, test, true)
  const importCache = await ensureImportCache(ctx)
  const cache = importCache ? { importCache } : {}
  return inEngineProject(ctx, 'tests_project', async (project) => {
    const gut = await runGut(ctx, project, tests, {
      log: jobOf(ctx).log('gut'),
      limit: testLimit(tests.length),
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

define({
  name: 'test',
  description:
    "Run the GUT unit tests: every *_test.gd under tests/, the named ones or those under a named folder, or with changed only those the checkout's change reaches. A change to a system's logic gets a GUT test; behaviour across copies is a scenario's (scenario run), and gameplay, look and feel get neither unless the brief asks. The gate runs none. All of a run's tests play in one headless Godot process in its own network namespace through GUT's CLI (addons/gut/), taking one slot of the machine's Godot pool. A failed assertion, an engine error or push_error() inside a test (expect one with assert_engine_error() or assert_push_error()), a test file GUT can't load, a leak at exit or a non-zero exit fails the run; the failure names each failed test function as <file>.<function> with its assertion and line, and each file GUT ran none of with its SCRIPT ERROR. A pass gives a line per test file with its passes and seconds; the run's log and GUT's JUnit XML, which has each test function's seconds, stay in the job. A test function has 30 s of wall time (the profile's tests.testBudget), from GUT starting it to its next, its before_each and after_each in it: one past it stops the run, which fails naming it as <file>.<function>, so make it faster (call what it tests with the delta it wants rather than waiting) or leave what spans seconds to a scenario. At that cap, or at the whole run's cap (CHECK_TEST_LIMIT seconds; by default 60 for one test file and 10 more for each other), the stacks of all the hung process's threads are appended to its log (gdb, from the dev shell), it is killed with SIGSEGV, and a copy of its log is kept in .tmp/godot-dev/timeouts/: that SIGSEGV and its backtrace are godot-dev's kill, not an engine crash. A run stopped at the whole run's cap names where GUT was, and keeps the verdicts of the files GUT had finished.",
  schema: z
    .object({
      names: z
        .array(z.string())
        .default([])
        .describe(
          'The tests to run, each once: a test by its file name with or without _test.gd (player_movement) or its path under tests/, or a folder under tests/ (tests/net) for every *_test.gd under it. A name matching no test fails with NO_TESTS. Default: every test.',
        ),
      changed: z
        .boolean()
        .default(false)
        .describe(
          "With no names, run only the tests whose loads (res:// paths, uids and class_names, transitively) include a file the checkout changed (uncommitted, staged or untracked); the result's note says how many ran and why the rest did not. The loads are read from the text: a res:// path a script builds (res://masks/%s.png) stands for every file under the part it spells out, and a bare res:// outside addons/ for every file; a class named in a string or comment, the main scene and the editor plug-ins load nothing, and an add-on loads none of the game's files. A path built with no res:// literal is beyond it: name the tests that load one. A change to tools/ or a root project file, a deletion or change of kind (Markdown and hidden folders aside), a modified .uid, a changed class_name, a change to what the autoloads load, or a merge in progress runs them all. Default false.",
        ),
      since: z
        .string()
        .optional()
        .describe(
          'A commit, branch or tag: as changed, but for every file changed since HEAD left it (from their merge base, so commits on it since add nothing), committed, staged or not, and every new one: what a branch changed, before it lands. Give names, changed or since, not two.',
        ),
    })
    .strict(),
  positional: ['names'],
  job: true,
  needs: { disk: true, memory: true },
  exclusive: true,
  dev: true,
  handler: (ctx, input) => runTests(ctx, input.names, testSelection(ctx.ws, input)),
  tally: testTally,
})
