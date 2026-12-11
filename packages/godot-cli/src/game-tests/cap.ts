import { closeSync, existsSync, openSync, readSync, statSync } from 'node:fs'
import { basename } from 'node:path'
import { StringDecoder } from 'node:string_decoder'

import { present } from '../core/narrow.ts'
import type { GateTestResult } from './junit.ts'

// GUT has no limit on a test's time, so a run's log is watched for the test function GUT is in: one
// past the profile's tests.testBudget stops the run as a hang does, and is named.

/** What GUT is running, read from its output. */
export interface RunningTest {
  /** The test file's path, as the run names it (tests/net/a_test.gd). */
  readonly file: string
  /** The test function, <file>[.<inner class>].<function>, or "<file>'s before_all". */
  readonly name: string
  /** The output line GUT started it on, which tells two runs of one name apart. */
  readonly marker: number
}

const scriptHeading = /^res:\/\/(\S+?\.gd)(?:\.(\w+))?$/u
const testStart = /^\* (\w+)/u
const summary = /^(?:\d+\/\d+ passed\.|= Run Summary)/u
const scriptSummary = /^(\d+)\/(\d+) passed\./u

/**
 * Each test file GUT printed a summary for, with its tests run and passed (an inner class's adding
 * to its file's): what a run stopped before its report still tells.
 * @param text - The text.
 * @returns Each test file GUT printed a summary for, with its tests run and passed.
 */
export function printedVerdicts(
  text: string,
): ReadonlyMap<string, { readonly ran: number; readonly passed: number }> {
  const printed = new Map<string, { ran: number; passed: number }>()
  let file: string | undefined
  for (const line of text.split('\n')) {
    const heading = scriptHeading.exec(line)
    const counts = scriptSummary.exec(line)
    if (heading !== null) file = heading[1]
    else if (counts !== null && file !== undefined) {
      const sum = printed.get(file) ?? { ran: 0, passed: 0 }
      printed.set(file, {
        ran: sum.ran + Number(counts[2]),
        passed: sum.passed + Number(counts[1]),
      })
    }
  }
  return printed
}

/** What GUT is running as its output is read a line at a time: the state runningTest folds. */
interface Following {
  readonly script?: { readonly file: string; readonly prefix: string }
  readonly running?: RunningTest
  /** The index of the next line. */
  readonly line: number
}

/**
 * What GUT is running once one more line of its output is read.
 * @param state - The state.
 * @param line - The line.
 * @returns What GUT is running once one more line of its output is read.
 */
function follow(state: Readonly<Following>, line: string): Following {
  const marker = state.line
  const next = { ...state, line: marker + 1 }
  const heading = scriptHeading.exec(line)
  const test = testStart.exec(line)
  if (heading !== null) {
    const file = present(heading[1], 'a file')
    const prefix = basename(file, '.gd') + (heading[2] === undefined ? '' : `.${heading[2]}`)
    return {
      ...next,
      script: { file, prefix },
      running: { file, name: `${prefix}'s before_all`, marker },
    }
  }
  if (test !== null && state.script !== undefined)
    return {
      ...next,
      running: {
        file: state.script.file,
        name: `${state.script.prefix}.${present(test[1], 'a test name')}`,
        marker,
      },
    }
  if (!summary.test(line)) return next
  const { running: _done, ...rest } = next
  return rest
}

/**
 * What GUT is running, from its output: the test function it last started (its `* test_x` line), or
 * under a script's heading before its first, the script's before_all; none once the script's or the
 * run's summary follows.
 * @param text - The text.
 * @returns What GUT is running, from its output.
 */
export function runningTest(text: string): RunningTest | undefined {
  return text.split('\n').reduce<Following>((state, line) => follow(state, line), { line: 0 })
    .running
}

/**
 * The whole lines a growing file gained since the last call, so a long log is read once rather than
 * on every poll; a file that shrank (a new run) is read again from its start.
 * @param path - The path.
 * @returns The whole lines a growing file gained since the last call.
 */
function lineFollower(path: string): () => string[] {
  let offset = 0
  let partial = ''
  let decoder = new StringDecoder('utf8')
  return () => {
    if (!existsSync(path)) return []
    const size = statSync(path).size
    if (size < offset) {
      offset = 0
      partial = ''
      decoder = new StringDecoder('utf8')
    }
    if (size === offset) return []
    const buffer = Buffer.alloc(size - offset)
    const fd = openSync(path, 'r')
    try {
      readSync(fd, buffer, 0, buffer.length, offset)
    } finally {
      closeSync(fd)
    }
    offset = size
    const text = partial + decoder.write(buffer)
    const whole = text.lastIndexOf('\n') + 1
    partial = text.slice(whole)
    return text.slice(0, whole).split('\n').slice(0, -1)
  }
}

/**
 * Watches a GUT run's log: its deadline is the running test function's start and the cap (Infinity
 * while none runs), and over() names the one that passed it before the run's own limit did. Each
 * poll reads only the lines the log gained.
 * @param log - The log file.
 * @param cap - The cap.
 * @param limit - The limit.
 * @returns What it gives.
 */
export function capWatch(
  log: string,
  cap: number,
  limit: number,
): { deadline: () => number; over: () => RunningTest | undefined } {
  const lines = lineFollower(log)
  let state: Following = { line: 0 }
  let current: (RunningTest & { since: number }) | undefined
  let over: RunningTest | undefined
  // The run's own limit counts from its start, which the first read follows by a quarter second.
  let runEnd: number | undefined
  return {
    deadline: () => {
      runEnd ??= Date.now() + limit * 1000
      state = lines().reduce<Following>((followed, line) => follow(followed, line), state)
      const now = state.running
      if (now === undefined) {
        current = undefined
        return Infinity
      }
      if (now.marker !== current?.marker) current = { ...now, since: Date.now() }
      const end = current.since + cap * 1000
      if (Date.now() > end && end < runEnd) over ??= now
      return end
    },
    over: () => over,
  }
}

/**
 * What fails a run stopped at the test function past the cap.
 * @param over - What it is over.
 * @param cap - The cap.
 * @returns What fails a run stopped at the test function past the cap.
 */
export function capProblem(over: RunningTest, cap: number): string {
  return `${over.name} ran past the ${cap} s cap of a test function (tests.testBudget)`
}

/**
 * The verdict of the test file whose test function ran past the cap, saying how to bring it under.
 * @param over - What it is over.
 * @param cap - The cap.
 * @returns The verdict of the test file whose test function ran past the cap, saying how to bring
 *   it under.
 */
export function overCap(over: RunningTest, cap: number): GateTestResult {
  return {
    test: over.file,
    ok: false,
    ran: 0,
    passed: 0,
    seconds: cap,
    failures: [
      `${over.name}: ran past the ${cap} s cap of a test function, and the run was stopped there: call what it tests with the delta it wants rather than waiting for frames or timers (docs/testing/unit-tests.md), or leave what spans seconds to a scenario`,
    ],
  }
}
