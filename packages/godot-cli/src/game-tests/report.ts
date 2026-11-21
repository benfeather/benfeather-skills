// test's report: the failure naming each failed test, and the tally line of a run.

import { basename } from 'node:path'

import { ToolError } from 'dev-runtime'

import { tallyLine } from '../core/render.ts'
import { importCacheNote, type ImportCacheReport } from '../engine/godot.ts'
import { runLinesText } from '../engine/run-output.ts'
import type { GutRun } from './run.ts'

/** The log lines a run's grep matched, as the end of its failure's message. */
function grepLines(gut: Readonly<GutRun>, grep: RegExp | undefined): string {
  if (gut.lines === undefined || grep === undefined) return ''
  const text = runLinesText(gut.lines, grep.source).replaceAll(/^/gmu, '  ')
  return `\nLines matching /${grep.source}/:\n${text}`
}

/**
 * What a failed run tells: the failing files' verdicts in full, a count of the passing ones, its
 * problem, log and report, and the scratch folder when a test wrote to it.
 */
function runDetails(gut: Readonly<GutRun>, scratch: string | undefined): Record<string, unknown> {
  const failed = gut.results.filter((r) => !r.ok)
  return {
    failed,
    passed: gut.results.length - failed.length,
    ...(gut.problem === undefined ? {} : { problem: gut.problem }),
    ...(gut.backtrace === undefined ? {} : { backtrace: gut.backtrace }),
    log: gut.log,
    junit: gut.junit,
    ...gut.lines,
    ...(scratch === undefined ? {} : { scratch }),
  }
}

/**
 * Names each failed test function with its assertion in the message, which the operation prints,
 * then the log lines a grep matched; the details are the run's (runDetails).
 */
export function testsFailed(
  gut: Readonly<GutRun>,
  importCache: ImportCacheReport | null,
  { note, grep, scratch }: Readonly<{ note?: string; grep?: RegExp; scratch?: string }>,
): ToolError {
  const failed = gut.results.filter((r) => !r.ok)
  const problem = gut.problem === undefined ? '' : ` The run failed: ${gut.problem}.`
  const kept =
    gut.kept === undefined
      ? ''
      : ` The hung run's log, with every thread's stack, is kept in ${gut.kept}.`
  return new ToolError(
    'TESTS_FAILED',
    `${failed.length} of ${gut.results.length} tests failed${failed.length === 0 ? '' : `: ${failed.flatMap((r) => r.failures).join('; ')}`}.${problem}${kept}${importCacheNote(importCache)}${note === undefined ? '' : ` It ${note}.`}${grepLines(gut, grep)}`,
    runDetails(gut, scratch),
  )
}

/**
 * A sharded run that a shard's rejected launch stopped, as that rejection: its code, `retryable`
 * and details are kept, so a busy machine (RESOURCE_BUSY, LOW_MEMORY) reads as one and is tried
 * again rather than fixed on the branch; what the shards told (runDetails) is beside them, as
 * `run`.
 */
export function launchFailed(
  launch: Readonly<ToolError>,
  gut: Readonly<GutRun>,
  scratch?: string,
): ToolError {
  const passed = gut.results.filter((r) => r.ok).length
  const own = launch.details
  const kept =
    typeof own === 'object' && own !== null && !Array.isArray(own) ? own : { details: own }
  return new ToolError(
    launch.code,
    `${launch.message} That stopped the run's other shards: ${passed} of the ${gut.results.length} test files they finished passed (the details' run, and ${gut.log ?? 'no log'}).`,
    { ...(own === null ? {} : kept), run: runDetails(gut, scratch) },
    { retryable: launch.retryable, cause: launch },
  )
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
export function testTally(
  result: Readonly<{ ok: boolean; data: unknown; error: Readonly<{ details: unknown }> | null }>,
): string | null {
  const verdicts = (result.ok ? result.data : result.error?.details) as TestVerdicts | null
  if (typeof verdicts?.passed !== 'number') return null
  const failed = (verdicts.failed ?? []).map((r) => ({ label: basename(r.test, '.gd'), ok: false }))
  const passed = (verdicts.tests ?? []).map((line) => ({
    label: line.split(':')[0] ?? '',
    ok: true,
  }))
  return tallyLine('tests', [...failed, ...passed], verdicts.passed + failed.length)
}

/** A line per test file of a passing run: its passes and seconds. */
export function passLines(gut: Readonly<GutRun>): string[] {
  return gut.results.map(
    (r) => `${basename(r.test, '.gd')}: ${r.passed} of ${r.ran} passed (${r.seconds} s)`,
  )
}
