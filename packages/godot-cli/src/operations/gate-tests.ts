import { basename } from 'node:path'

import { z } from 'zod'

import { config } from '../core/config.ts'
import { files, localPath, ToolError } from '../core/context.ts'
import { define, type Context } from '../core/operations.ts'
import { tallyLine } from '../core/render.ts'
import {
  inEngineProject,
  importCacheNote,
  ensureImportCache,
  type ImportCacheReport,
} from './godot.ts'
import { runConfiguredTests } from './test-command.ts'
import { changeSelection, type TestReach } from './test-reach.ts'
import { requireGut, runGut, testLimit, type GutRun } from './test-run.ts'

/** Every test: each file under the tests directory, at any depth, ending in the suffix. */
function everyTest(ctx: Context): string[] {
  const policy = config(ctx.ws).tests
  return files(ctx.ws)
    .filter((p) => p.startsWith(policy.directory + '/') && p.endsWith(policy.suffix))
    .toSorted()
}

/**
 * The tests' paths: the named ones, once each, or every one. A name is a test's file name, with or
 * without its suffix (snapshot_buffer, snapshot_buffer_test.gd), its path, or a folder's path under
 * the tests directory for every test under it; one matching no test stops with NO_TESTS.
 */
export function selectTests(ctx: Context, names: readonly string[]): string[] {
  const policy = config(ctx.ws).tests
  const every = everyTest(ctx)
  if (names.length === 0) return every
  const named = names.flatMap((name) => {
    const path = name.replace(/\/+$/u, '')
    const file = path.endsWith(policy.suffix)
      ? path
      : path.replace(/(?:_test)?\.gd$/u, '').replace(/_test$/u, '') + policy.suffix
    const matched = every.filter((p) =>
      path === policy.directory || path.startsWith(policy.directory + '/')
        ? p === path || p.startsWith(path + '/')
        : basename(p) === file,
    )
    if (matched.length === 0)
      throw new ToolError(
        'NO_TESTS',
        `${name} matches no *${policy.suffix} under ${policy.directory}/: name a test by its file name or path, or a folder under ${policy.directory}/, or use --changed.`,
      )
    return matched
  })
  return [...new Set(named)]
}

/**
 * Names each failed test function with its assertion in the message, which the operation prints;
 * the details hold the failing files' verdicts in full and only a count of the passing ones.
 */
function testsFailed(
  gut: Readonly<GutRun>,
  importCache: ImportCacheReport | null,
  note: string | undefined,
): ToolError {
  const failed = gut.results.filter((r) => !r.ok)
  const problem = gut.problem === undefined ? '' : ` The run failed: ${gut.problem}.`
  const kept =
    gut.kept === undefined
      ? ''
      : ` The hung run's log, with every thread's stack, is kept in ${gut.kept}.`
  return new ToolError(
    'TESTS_FAILED',
    `${failed.length} of ${gut.results.length} tests failed${failed.length === 0 ? '' : `: ${failed.flatMap((r) => r.failures).join('; ')}`}.${problem}${kept}${importCacheNote(importCache)}${note === undefined ? '' : ` It ${note}.`}`,
    {
      failed,
      passed: gut.results.length - failed.length,
      ...(gut.problem === undefined ? {} : { problem: gut.problem }),
      ...(gut.backtrace === undefined ? {} : { backtrace: gut.backtrace }),
      log: gut.log,
      junit: gut.junit,
    },
  )
}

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
    const gut = await runGut(ctx, project, tests, ctx.job!.log('gut'), testLimit())
    if (gut.problem !== undefined || gut.results.some((r) => !r.ok))
      throw testsFailed(gut, importCache, note)
    return {
      passed: gut.results.length,
      ...(note === undefined ? {} : { note }),
      tests: gut.results.map(
        (r) => `${basename(r.test, '.gd')}: ${r.passed} of ${r.ran} passed (${r.seconds} s)`,
      ),
      seconds: gut.seconds,
      log: gut.log,
      junit: gut.junit,
      ...cache,
    }
  })
}

/** The fields of a test run's result testTally reads. */
interface TestVerdicts {
  readonly passed?: number | boolean
  readonly tests?: readonly string[]
  readonly failed?: readonly { readonly test: string }[]
}

/**
 * Each test with its verdict, failures first, and how many passed: a pass names its tests only when
 * they were named, and a failure counts its passes without naming them.
 */
function testTally(
  result: Readonly<{ ok: boolean; data: unknown; error: Readonly<{ details: unknown }> | null }>,
): string | null {
  const verdicts = (result.ok ? result.data : result.error?.details) as TestVerdicts | null
  if (typeof verdicts?.passed !== 'number') return null
  const failed = (verdicts.failed ?? []).map((r) => ({ label: basename(r.test, '.gd'), ok: false }))
  const passed = (verdicts.tests ?? []).map((line) => ({ label: line.split(':')[0]!, ok: true }))
  return tallyLine('tests', [...failed, ...passed], verdicts.passed + failed.length)
}

define({
  name: 'test',
  description:
    "Run the GUT unit tests of the core systems (networking, the lobby's host and client, voice, the game clock, snapshot buffering, scene spawning): every *_test.gd under tests/, the named ones or those under a named folder, or with changed only those the checkout's change reaches. A change to a core system gets a GUT test; behaviour across copies is a scenario's (scenario run), and gameplay, look and feel get neither unless the brief asks (docs/testing/unit-tests.md). The gate runs none. All of a run's tests play in one headless Godot process in its own network namespace through GUT's CLI (addons/gut/), taking one slot of the machine's Godot pool. A failed assertion, an engine error or push_error() inside a test (expect one with assert_engine_error() or assert_push_error()), a test file GUT can't load, a leak at exit or a non-zero exit fails the run; the failure names each failed test function as <file>.<function> with its assertion and line, and each file GUT ran none of with its SCRIPT ERROR. A pass gives a line per test file with its passes and seconds; the run's log and GUT's JUnit XML, which has each test function's seconds, stay in the job. A test function has 30 s of wall time (the profile's tests.testBudget), from GUT starting it to its next, its before_each and after_each in it: one past it stops the run, which fails naming it as <file>.<function>, so make it faster (call what it tests with the delta it wants rather than waiting) or leave what spans seconds to a scenario. At that cap, or at CHECK_TEST_LIMIT seconds for the whole run (default 60), the stacks of all the hung process's threads are appended to its log (gdb, from the dev shell), it is killed with SIGSEGV, and a copy of its log is kept in .tmp/godot-dev/timeouts/.",
  schema: z
    .object({
      names: z
        .array(z.string())
        .default([])
        .describe(
          'The tests to run, each once: a test by its file name with or without _test.gd (snapshot_buffer) or its path under tests/, or a folder under tests/ (tests/net) for every *_test.gd under it. A name matching no test fails with NO_TESTS. Default: every test.',
        ),
      changed: z
        .boolean()
        .default(false)
        .describe(
          "With no names, run only the tests whose loads (res:// paths, uids and class_names, transitively) include a file the checkout changed (uncommitted, staged or untracked); the result's note says how many ran and why the rest did not. The loads are read from the text: a res:// path a script builds (res://masks/%s.png) stands for every file under the part it spells out, and a bare res:// outside addons/ for every file; a class named in a string or comment, the main scene and the editor plug-ins load nothing, and an add-on loads none of the game's files. A path built with no res:// literal is beyond it: name the tests that load one. A change to tools/ or a root project file, a deletion or change of kind (Markdown and hidden folders aside), a modified .uid, a changed class_name, a change to what the autoloads load, or a merge in progress runs them all. Default false.",
        ),
    })
    .strict(),
  positional: ['names'],
  job: true,
  needs: { disk: true, memory: true },
  exclusive: true,
  dev: true,
  handler: (ctx, input) =>
    runTests(
      ctx,
      input.names,
      input.changed && input.names.length === 0 ? changeSelection(ctx.ws, false) : undefined,
    ),
  tally: testTally,
})
