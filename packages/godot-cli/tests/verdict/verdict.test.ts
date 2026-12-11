// The verdict module: cases in, a run's verdict out, with no engine on the path.
import { ToolError } from '@benfeather-skills/engine-runtime'
import { expect, it } from 'vitest'

import { renderError } from '../../src/core/render.ts'
import { carriedVerdict, failedLine, verdictLine } from '../../src/verdict/verdict-line.ts'
import { requireVerdict, verdictOf, type Case, type Run } from '../../src/verdict/verdict.ts'

/**
 * The ToolError requireVerdict refuses `run` with.
 * @param run - The run.
 * @param code - The code.
 * @returns The ToolError requireVerdict refuses `run` with.
 */
function refusal(run: Run, code: string): ToolError {
  try {
    requireVerdict(run, code)
  } catch (thrown) {
    if (thrown instanceof ToolError) return thrown
  }
  throw new Error('the verdict stood')
}

const passed = (name: string): Case => ({ name, ok: true, seconds: 1.5 })
const failed = (name: string): Case => ({
  name,
  ok: false,
  failure: { point: `${name} broke`, measured: '41 ms', bound: '33 ms', at: '2.4 s' },
  replay: `godot-cli scenario run ${name}`,
})

it('a run whose cases all passed passes, naming them', () => {
  const verdict = verdictOf({ noun: 'test', cases: [passed('a'), passed('b')] })
  expect(verdict.outcome).toBe('passed')
  expect(verdict.failures).toEqual([])
  expect(verdict.line).toMatch(/^2 of 2 tests passed/u)
  expect(verdict.line).toContain('a, b')
  expect(requireVerdict({ noun: 'test', cases: [passed('a')] }, 'TESTS_FAILED')).toMatchObject({
    outcome: 'passed',
  })
})

it('a failed case fails the run, its point measured against its bound, its time and replay shown', () => {
  const verdict = verdictOf({ noun: 'test', cases: [passed('a'), failed('b')] })
  expect(verdict.outcome).toBe('failed')
  expect(verdict.failures.map((c) => c.name)).toEqual(['b'])
  expect(verdict.line).toMatch(/^1 of 2 tests passed; FAIL b/u)
  for (const part of ['b broke', '41 ms', '33 ms', '2.4 s', 'godot-cli scenario run b'])
    expect(verdict.text).toContain(part)
})

it('plain text shows the first 10 failures and counts the rest', () => {
  const cases = Array.from({ length: 13 }, (_, i) => failed(`case_${i}`))
  const verdict = verdictOf({ noun: 'case', cases })
  expect(verdict.failures).toHaveLength(13)
  expect(verdict.text).toContain('case_9 broke')
  expect(verdict.text).not.toContain('case_10 broke')
  expect(verdict.text).toMatch(/\b3 more/u)
})

it('a run that reports fewer cases than it expected fails, saying how many are missing', () => {
  const run = { noun: 'seed', cases: [passed('seed 0'), passed('seed 1')], expected: 4 }
  const verdict = verdictOf(run)
  expect(verdict.outcome).toBe('failed')
  expect(verdict.line).toMatch(/^2 of 4 seeds passed; 2 not reported/u)
  expect(() => requireVerdict(run, 'SWEEP_FAILED')).toThrow(ToolError)
})

it('a run in which nothing ran fails unless a selection by change says why nothing was to run', () => {
  const named = { noun: 'scenario run', cases: [] }
  expect(verdictOf(named).outcome).toBe('nothing ran')
  expect(verdictOf(named).line).toMatch(/^nothing ran/u)
  expect(() => requireVerdict(named, 'SCENARIOS_FAILED')).toThrow(/nothing ran/u)
  const why = 'the change reaches no check scenario'
  const selected = requireVerdict({ ...named, nothingToRun: why }, 'SCENARIOS_FAILED')
  expect(selected.outcome).toBe('nothing ran')
  expect(selected.line).toContain(why)
})

it('passed cases kept only as a count are counted with the named ones', () => {
  const verdict = verdictOf({ noun: 'test', cases: [failed('b')], passedUnnamed: 40 })
  expect(verdict.outcome).toBe('failed')
  expect(verdict.line).toMatch(/^40 of 41 tests passed; FAIL b/u)
  expect(verdictOf({ noun: 'test', cases: [], passedUnnamed: 3 }).outcome).toBe('passed')
})

it('a failure carries its verdict and every case, which the job views read the line from', () => {
  const run = { noun: 'test', cases: [passed('a'), failed('b')] }
  const error = refusal(run, 'TESTS_FAILED')
  expect(error.code).toBe('TESTS_FAILED')
  expect(error.message).toBe(verdictOf(run).text)
  expect(error.details).toMatchObject({ cases: run.cases })
  const view = { code: 'TESTS_FAILED', message: '', details: error.details, retryable: false }
  expect(verdictLine({ ok: false, data: null, error: view })).toBe(verdictOf(run).line)
  expect(verdictLine({ ok: true, data: { runs: [] }, error: null })).toBeNull()
})

it('a failed verdict renders as its text alone, its cases left to --json', () => {
  const cases = Array.from({ length: 12 }, (_, i) => failed(`case_${i}`))
  const run = { noun: 'case', cases }
  const error = refusal(run, 'CASES_FAILED')
  const shown = renderError({ code: error.code, message: error.message, details: error.details })
  expect(shown).toBe(`CASES_FAILED: ${verdictOf(run).text}`)
})

it('a run-wide problem fails the run beside its counted cases, named with its point, not counted as one', () => {
  const hung: Case = { name: 'exit', ok: false, counted: false, failure: { point: 'hung' } }
  const verdict = verdictOf({ noun: 'test', cases: [passed('a'), hung], expected: 2 })
  expect(verdict.outcome).toBe('failed')
  expect(verdict.line).toMatch(/^1 of 2 tests passed; 1 not reported; FAIL exit: hung/u)
  expect(verdict.failures.map((c) => c.name)).toEqual(['exit'])
  const alone = verdictOf({ noun: 'test', cases: [hung], expected: 2 })
  expect(alone.outcome).toBe('failed')
  expect(alone.line).toMatch(/^0 of 2 tests passed; 2 not reported; FAIL exit: hung/u)
})

it("a run-wide problem's long point is cut short in the line and shown whole below it", () => {
  const point = `it reached the run's cap of 70 s ${'and kept going '.repeat(10)}until killed`
  const verdict = verdictOf({
    noun: 'test',
    cases: [passed('a'), { name: 'exit', ok: false, counted: false, failure: { point } }],
  })
  expect(verdict.line).toContain("FAIL exit: it reached the run's cap of 70 s")
  expect(verdict.line).not.toContain('until killed')
  expect(verdict.text).toContain(point)
})

it("a run-wide problem with no point fails as 'failed'; one point of a single long word is cut mid-word", () => {
  const bare: Case = { name: 'exit', ok: false, counted: false }
  expect(verdictOf({ noun: 'test', cases: [passed('a'), bare] }).line).toContain(
    'FAIL exit: failed',
  )
  const word = 'x'.repeat(200)
  const long: Case = { name: 'exit', ok: false, counted: false, failure: { point: word } }
  const line = verdictOf({ noun: 'test', cases: [long] }).line
  expect(line).toContain(`FAIL exit: ${'x'.repeat(80)} …`)
  expect(line).not.toContain(word)
})

it('a failure measured with no bound shows what it measured alone', () => {
  const slow: Case = { name: 'b', ok: false, failure: { point: 'b slowed', measured: '41 ms' } }
  const verdict = verdictOf({ noun: 'test', cases: [slow] })
  expect(verdict.text).toContain('b slowed: 41 ms')
  expect(verdict.text).not.toContain('against')
})

it("a failed result's line leaves out the cases that passed; a result with no verdict has none", () => {
  const verdict = verdictOf({ noun: 'test', cases: [passed('a'), failed('b'), passed('c')] })
  const details = { verdict: { outcome: verdict.outcome, line: verdict.line } }
  const result = {
    ok: false,
    data: null,
    error: { code: 'TESTS_FAILED', message: '', details, retryable: false },
  }
  expect(failedLine(result)).toBe('2 of 3 tests passed; FAIL b')
  expect(failedLine({ ok: true, data: {}, error: null })).toBeNull()
  // A verdict carried without its cases has none.
  expect(carriedVerdict(details)?.cases).toEqual([])
})
