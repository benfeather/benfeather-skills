// A stress run as the verdict module reads it: a case a copy of the test (GLOSSARY.md: case).

import { basename } from 'node:path'

import { verdictLine } from '../verdict/verdict-line.ts'
import {
  requireVerdict,
  verdictData,
  verdictOf,
  type Case,
  type Refusal,
  type VerdictData,
} from '../verdict/verdict.ts'
import type { GutRun } from './run.ts'
import { testRun } from './test-cases.ts'

/** How one copy of the stressed test ended. */
export interface StressCopy {
  readonly copy: number
  readonly ok: boolean
  readonly exitCode: number
  readonly seconds: number
  readonly timedOut: boolean
  readonly backtrace: boolean
  readonly stacks: boolean
  readonly log: string | null
}

/** Whether a copy was killed at the limit or left stacks or a backtrace, after its exit. */
function stressMarks(c: StressCopy): string {
  return `${c.timedOut ? ', killed at the limit' : ''}${c.stacks ? ', its stacks in its log' : ''}${c.backtrace ? ', backtrace in its log' : ''}`
}

/** A copy as a case of the stress run's verdict, a failed one with how it ended and its log. */
function copyCase(name: string, c: StressCopy): Case {
  const copy = `${name}_${c.copy}`
  if (c.ok) return { name: copy, ok: true, seconds: c.seconds }
  return {
    name: copy,
    ok: false,
    seconds: c.seconds,
    failure: { point: `exit ${c.exitCode}${stressMarks(c)}`, text: `log: ${c.log ?? 'none'}` },
  }
}

/** Whether a copy's GUT run of `test` passed, as the test run's verdict judges it. */
export function copyPassed(test: string, gut: Readonly<GutRun>): boolean {
  return verdictOf(testRun([test], gut)).outcome === 'passed'
}

/**
 * What a stress run carries of its verdict when every copy passed, each copy a case.
 *
 * @throws ToolError STRESS_FAILED when a copy failed, its details `more.details` beside the verdict
 */
export function requireCopiesPassed(
  name: string,
  copies: readonly StressCopy[],
  more: Refusal,
): VerdictData {
  const cases = copies.map((c) => copyCase(name, c))
  return verdictData(requireVerdict({ noun: 'run', cases }, 'STRESS_FAILED', more), cases)
}

/** A stress pass as text: each copy's exit, each log with stacks, then the verdict's line. */
export function stressText(data: unknown): string {
  const { test, copies, backtraces } = data as {
    test: string
    copies: StressCopy[]
    backtraces: string[]
  }
  const name = basename(test, '.gd')
  return [
    ...copies.map(
      (c) => `${name}_${c.copy}: exit ${c.exitCode} after ${c.seconds} s${stressMarks(c)}`,
    ),
    ...backtraces.map((log) => `Stacks or backtrace (it hung or crashed): ${log}`),
    verdictLine({ ok: true, data, error: null }) ?? '',
  ].join('\n')
}
