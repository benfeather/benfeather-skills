// A GUT run and its files' verdicts, as tests of merged and settled shards build them.
import type { Result } from '@benfeather-skills/engine-runtime'
import { expect } from 'vitest'
import { z } from 'zod'

import { type ChildRun, type ChildStep, childPass } from '../../src/extensions/merge/merge-child.ts'
import type { GateTestResult } from '../../src/game-tests/junit.ts'
import type { GutRun } from '../../src/game-tests/run.ts'

/**
 * A file's verdict: passed, or failed with one failure.
 * @param test - The test.
 * @param ok - Whether it passed.
 * @returns A file's verdict.
 */
export function verdict(test: string, ok = true): GateTestResult {
  return { test, ok, ran: 2, passed: ok ? 2 : 1, seconds: 0.5, failures: ok ? [] : [`${test}: x`] }
}

/**
 * A shard's run of `tests`, every one passing unless changed.
 * @param tests - The tests.
 * @param changes - The changes.
 * @returns A shard's run of `tests`, every one passing unless changed.
 */
export function run(tests: readonly string[], changes: Partial<GutRun> = {}): GutRun {
  return {
    results: tests.map((test) => verdict(test)),
    problem: undefined,
    exitCode: 0,
    timedOut: false,
    seconds: 10,
    log: '/job/logs/gut-x.log',
    junit: '/job/logs/gut-x.junit.xml',
    hasBacktrace: false,
    hasStacks: false,
    ...changes,
  }
}

/**
 * What a test run's data carries when every one of its `count` test files passed.
 * @param count - The count.
 * @returns What a test run's data carries when every one of its `count` test files passed.
 */
export function passedTests(count: number): Record<string, unknown> {
  const line: unknown = expect.stringMatching(new RegExp(`^${count} of ${count} tests passed`, 'u'))
  return { verdict: { outcome: 'passed', line } }
}

/**
 * The names of the cases a result carries, those that passed or those that failed.
 * @param carried - The carried.
 * @param ok - Whether it passed.
 * @returns The names of the cases a result carries, those that passed or those that failed.
 */
export function caseNames(carried: unknown, ok: boolean): string[] {
  const { cases } = z
    .looseObject({ cases: z.array(z.looseObject({ name: z.string(), ok: z.boolean() })) })
    .parse(carried)
  return cases.filter((c) => c.ok === ok).map((c) => c.name)
}

/** A GUT checkout's test files, as the stand-in engine plays them: one hangs, one fails, one breaks. */
export const gateTests: Readonly<Record<string, string>> = {
  'addons/gut/gut_cmdln.gd': 'extends SceneTree\n',
  'tests/hang_test.gd': 'extends GutTest\n',
  'tests/net/fine_test.gd': 'extends GutTest\n',
  'tests/clock/fail_test.gd': 'extends GutTest\n',
  'tests/net/broken_test.gd': 'extends GutTest\n',
}

/**
 * Merge's failure for a GUT run that reported `error`.
 * @param error - The error.
 * @returns Merge's failure for a GUT run that reported `error`.
 */
export function mergeFailure(error: NonNullable<Result['error']>): unknown {
  const step: ChildStep = {
    branch: 'agent',
    worktree: '/wt',
    what: 'Its GUT tests',
    code: 'TESTS_FAILED',
    state: 'tests-failed',
    ownCode: true,
  }
  const reported: ChildRun<unknown> = {
    exitCode: 1,
    timedOut: false,
    signal: null,
    log: '/wt/gut.log',
    output: '',
    result: { ok: false, error },
  }
  try {
    childPass(reported, step)
  } catch (failure) {
    return failure
  }
  throw new Error('expected merge to fail the run')
}
