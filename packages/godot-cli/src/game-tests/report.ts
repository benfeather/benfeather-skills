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
 * Names each failed test function with its assertion in the message, which the operation prints,
 * then the log lines a grep matched; the details hold the failing files' verdicts in full, only a
 * count of the passing ones, and the scratch folder when a test wrote to it.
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
    {
      failed,
      passed: gut.results.length - failed.length,
      ...(gut.problem === undefined ? {} : { problem: gut.problem }),
      ...(gut.backtrace === undefined ? {} : { backtrace: gut.backtrace }),
      log: gut.log,
      junit: gut.junit,
      ...gut.lines,
      ...(scratch === undefined ? {} : { scratch }),
    },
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
