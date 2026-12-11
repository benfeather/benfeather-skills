// test's report: a run's verdict over its test files, and the failure naming each failed test.

import { ToolError } from '@benfeather-skills/engine-runtime'

import { importCacheNote, type ImportCacheReport } from '../engine/godot.ts'
import { runLinesText } from '../engine/run-output.ts'
import { requireVerdict, verdictData, verdictOf, type VerdictData } from '../verdict/verdict.ts'
import type { GutRun } from './run.ts'
import { testRun } from './test-cases.ts'

/**
 * The log lines a run's grep matched, for the end of its failure's message.
 * @param gut - GUT's run.
 * @param grep - The grep.
 * @returns The log lines a run's grep matched, for the end of its failure's message.
 */
function grepLines(gut: Readonly<GutRun>, grep: RegExp | undefined): string {
  if (gut.lines === undefined || grep === undefined) return ''
  const text = runLinesText(gut.lines, grep.source).replaceAll(/^/gmu, '  ')
  return `Lines matching /${grep.source}/:\n${text}`
}

/**
 * What a failed run keeps beside its verdict: its problem and backtrace, log and report, the log
 * lines a grep matched, and the scratch folder when a test wrote to it.
 * @param gut - GUT's run.
 * @param scratch - The scratch.
 * @returns What a failed run keeps beside its verdict.
 */
function runDetails(gut: Readonly<GutRun>, scratch: string | undefined): Record<string, unknown> {
  return {
    ...(gut.problem === undefined ? {} : { problem: gut.problem }),
    ...(gut.backtrace === undefined ? {} : { backtrace: gut.backtrace }),
    log: gut.log,
    junit: gut.junit,
    ...gut.lines,
    ...(scratch === undefined ? {} : { scratch }),
  }
}

/**
 * What GUT's run tells after its verdict's text: the hung log kept, the import, how tests were
 * picked.
 * @param gut - GUT's run.
 * @param importCache - The import cache.
 * @param options - Its options.
 * @param options.note - The note.
 * @param options.grep - The grep.
 * @returns What GUT's run tells after its verdict's text.
 */
function runNote(
  gut: Readonly<GutRun>,
  importCache: ImportCacheReport | null,
  { note, grep }: Readonly<{ note?: string; grep?: RegExp }>,
): string {
  const kept =
    gut.kept === undefined
      ? ''
      : ` The hung run's log, with every thread's stack, is kept in ${gut.kept}.`
  const picked = note === undefined ? '' : ` It ${note}.`
  return [`${kept}${importCacheNote(importCache)}${picked}`.trim(), grepLines(gut, grep)]
    .filter((part) => part !== '')
    .join('\n')
}

/**
 * What a passed run carries of its verdict over `tests` (testRun, verdictData), else TESTS_FAILED:
 * its message the verdict's text, naming each failed test with its failed functions and assertions,
 * then the log lines a grep matched; its details the verdict and cases beside the run's
 * (runDetails).
 *
 * @param tests - The tests.
 * @param gut - GUT's run.
 * @param importCache - The import cache.
 * @param options - Its options.
 * @param options.note - The note.
 * @param options.grep - The grep.
 * @param options.scratch - The scratch.
 * @returns What a passed run carries of its verdict over `tests`.
 * @throws ToolError TESTS_FAILED for a failed run, or one that reported no test
 */
export function requireTestsPassed(
  tests: readonly string[],
  gut: Readonly<GutRun>,
  importCache: ImportCacheReport | null,
  { note, grep, scratch }: Readonly<{ note?: string; grep?: RegExp; scratch?: string }>,
): VerdictData {
  const run = testRun(tests, gut)
  const verdict = requireVerdict(run, 'TESTS_FAILED', {
    note: runNote(gut, importCache, {
      ...(note === undefined ? {} : { note }),
      ...(grep === undefined ? {} : { grep }),
    }),
    details: runDetails(gut, scratch),
  })
  return verdictData(verdict, run.cases)
}

/**
 * A sharded run that a shard's rejected launch stopped, as that rejection: its code, `retryable`
 * and details are kept, so a busy machine (RESOURCE_BUSY, LOW_MEMORY) reads as one and is tried
 * again rather than fixed on the branch; the verdict the shards gave is beside them, with their log
 * and report as `run`.
 * @param launch - The launch.
 * @param tests - The tests.
 * @param gut - GUT's run.
 * @param scratch - The scratch.
 * @returns A sharded run that a shard's rejected launch stopped, as that rejection.
 */
export function launchFailed(
  launch: Readonly<ToolError>,
  tests: readonly string[],
  gut: Readonly<GutRun>,
  scratch?: string,
): ToolError {
  const run = testRun(tests, gut)
  const verdict = verdictOf(run)
  const own = launch.details
  const kept =
    typeof own === 'object' && own !== null && !Array.isArray(own) ? own : { details: own }
  return new ToolError(
    launch.code,
    `${launch.message} That stopped the run's other shards: ${verdict.line} (the details' cases, and ${gut.log}).`,
    {
      ...(own === null ? {} : kept),
      ...verdictData(verdict, run.cases),
      run: runDetails(gut, scratch),
    },
    { retryable: launch.retryable, cause: launch },
  )
}
