// A GUT run as the verdict module reads it: a case a test file, and an uncounted one for what
// failed the run as a whole.

import { basename } from 'node:path'

import type { Case, Run } from '../verdict/verdict.ts'
import type { GateTestResult } from './junit.ts'
import type { GutRun } from './run.ts'

/**
 * A test's name as test takes it: its file name without .gd.
 * @param test - The test.
 * @returns A test's name as test takes it.
 */
const testName = (test: string): string => basename(test, '.gd')

/**
 * What failed in a test file: how many of its functions, or why none ran.
 * @param result - The result.
 * @returns What failed in a test file.
 */
function failurePoint(result: Readonly<GateTestResult>): string {
  if (result.ran > 0) return `${result.ran - result.passed} of its ${result.ran} functions failed`
  // A file none of whose tests ran has one failure: why.
  return result.failures.join('; ').replace(`${testName(result.test)}: `, '')
}

/**
 * The one test function that failed in a test file, from its failures (`<file>.<function>: …`), or
 * undefined when none or several did, or none of it ran.
 * @param result - The result.
 * @returns The one test function that failed in a test file, from its failures.
 */
function soleFailedFunction(result: Readonly<GateTestResult>): string | undefined {
  const prefix = `${testName(result.test)}.`
  const functions = result.failures.flatMap((failure) => {
    const name = failure.startsWith(prefix) ? failure.slice(prefix.length).split(':', 1)[0] : ''
    return name !== undefined && /^\w+$/u.test(name) ? [name] : []
  })
  return functions.length === 1 ? functions[0] : undefined
}

/**
 * The command that replays a failed test file: its one failed function alone, else all of it.
 * @param result - The result.
 * @returns The command that replays a failed test file.
 */
function replayOf(result: Readonly<GateTestResult>): string {
  const only = soleFailedFunction(result)
  return `godot-cli test ${testName(result.test)}${only === undefined ? '' : ` --test ${only}`}`
}

/**
 * A test file's case: its seconds, and when it failed, each failed function with its assertion.
 * @param result - The result.
 * @returns A test file's case.
 */
function fileCase(result: Readonly<GateTestResult>): Case {
  const name = testName(result.test)
  if (result.ok) return { name, ok: true, seconds: result.seconds }
  return {
    name,
    ok: false,
    seconds: result.seconds,
    failure: {
      point: failurePoint(result),
      ...(result.ran > 0 ? { text: result.failures.join('\n') } : {}),
    },
    replay: replayOf(result),
  }
}

/**
 * The run's cases: one a test file it played, and a failed, uncounted one named `exit` for a
 * problem that failed the run as a whole (a hang, a leak at exit, an exit no failure explains, a
 * shard that could not start). It expects a case for each of `tests`, so a shard that reported none
 * of its files fails as not reported.
 *
 * @param tests - The test files the run meant to play, by path
 * @param gut - The run as GUT and its shards ended
 * @returns The run's cases.
 */
export function testRun(tests: readonly string[], gut: Readonly<GutRun>): Run {
  const exit: Case[] =
    gut.problem === undefined
      ? []
      : [{ name: 'exit', ok: false, counted: false, failure: { point: gut.problem } }]
  return {
    noun: 'test',
    cases: [...gut.results.map((r) => fileCase(r)), ...exit],
    expected: tests.length,
  }
}
