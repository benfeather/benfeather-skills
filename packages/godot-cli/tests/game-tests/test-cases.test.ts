// A GUT run's verdict over its test files: what passes, what fails, and what reported nothing.
import { ToolError } from '@benfeather-skills/engine-runtime'
import { expect, it } from 'vitest'

import { requireTestsPassed } from '../../src/game-tests/report.ts'
import type { GutRun } from '../../src/game-tests/run.ts'
import { mergeRuns } from '../../src/game-tests/shards.ts'
import { testRun } from '../../src/game-tests/test-cases.ts'
import { verdictOf } from '../../src/verdict/verdict.ts'
import { run, verdict } from '../support/gut-run.ts'

const outputs = { log: '/job/logs/gut.log', junit: '/job/logs/gut.junit.xml', seconds: 12 }

/**
 * The ToolError requireTestsPassed fails `gut` with.
 * @param tests - The tests.
 * @param gut - GUT's run.
 * @returns The ToolError requireTestsPassed fails `gut` with.
 */
function failure(tests: readonly string[], gut: GutRun): ToolError {
  try {
    requireTestsPassed(tests, gut, null, {})
  } catch (thrown) {
    if (thrown instanceof ToolError) return thrown
  }
  throw new Error('the run passed')
}

it('a run whose files all passed passes, carrying each file as a case', () => {
  const tests = ['tests/a_test.gd', 'tests/b_test.gd']
  const carried = requireTestsPassed(tests, run(tests), null, {})
  expect(carried.verdict.outcome).toBe('passed')
  expect(carried.cases.map((c) => c.name)).toEqual(['a_test', 'b_test'])
})

it('a failed file fails the run, naming its failed functions and how to replay it', () => {
  const tests = ['tests/a_test.gd', 'tests/b_test.gd']
  const gut = run(tests, {
    results: [verdict('tests/a_test.gd'), verdict('tests/b_test.gd', false)],
  })
  const error = failure(tests, gut)
  expect(error.code).toBe('TESTS_FAILED')
  expect(error.message).toMatch(/^1 of 2 tests passed; FAIL b_test/u)
  expect(error.message).toContain('tests/b_test.gd: x')
  expect(error.message).toContain('godot-cli test b_test')
  expect(error.details).toMatchObject({ verdict: { outcome: 'failed' }, log: gut.log })
})

it('a problem that failed the run as a whole fails it when every file passed', () => {
  const tests = ['tests/a_test.gd']
  const error = failure(tests, run(tests, { problem: 'ERROR: 1 resources still in use at exit.' }))
  expect(error.message).toContain('FAIL exit: ERROR: 1 resources still in use at exit.')
})

it('an empty GUT run is nothing ran, never a pass', () => {
  const error = failure(['tests/a_test.gd'], run([]))
  expect(error.details).toMatchObject({ verdict: { outcome: 'nothing ran' } })
  expect(verdictOf(testRun([], run([]))).outcome).toBe('nothing ran')
})

it('a shard that reported none of its files fails the run as not reported, though nothing failed', () => {
  const order = ['tests/a_test.gd', 'tests/b_test.gd', 'tests/c_test.gd']
  const merged = mergeRuns(
    order,
    [
      { tests: ['tests/a_test.gd'], run: run(['tests/a_test.gd']) },
      { tests: ['tests/b_test.gd', 'tests/c_test.gd'], run: run([]) },
    ],
    outputs,
  )
  const verdicts = verdictOf(testRun(order, merged))
  expect(verdicts.outcome).toBe('failed')
  expect(verdicts.line).toMatch(/^1 of 3 tests passed; 2 not reported/u)
})

it('a hang counts the test files only, naming the hang beside them', () => {
  const tests = ['tests/a_test.gd', 'tests/b_test.gd']
  const error = failure(
    tests,
    run(tests, { results: [verdict('tests/a_test.gd')], problem: 'hung' }),
  )
  expect(error.message).toMatch(/^1 of 2 tests passed; 1 not reported; FAIL exit: hung/u)
})

it("a failed file's replay runs its one failed function alone, and the whole file when more failed", () => {
  const one = { ...verdict('tests/a_test.gd', false), failures: ['a_test.test_jump: expected 1'] }
  const two = {
    ...verdict('tests/b_test.gd', false),
    failures: ['b_test.test_jump: expected 1', 'b_test.test_land: expected 2'],
  }
  const tests = ['tests/a_test.gd', 'tests/b_test.gd']
  const { cases } = testRun(tests, run(tests, { results: [one, two] }))
  expect(cases.map((c) => c.replay)).toEqual([
    'godot-cli test a_test --test test_jump',
    'godot-cli test b_test',
  ])
})
