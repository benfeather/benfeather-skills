import { ToolError } from '@benfeather-skills/engine-runtime'
import { expect, it } from 'vitest'

import { renderError } from '../../src/core/render.ts'
import { verdictData, verdictOf } from '../../src/verdict/verdict.ts'
import { requireSteps, type StepResult } from '../../src/verify/step-cases.ts'
import { stepRunner } from '../../src/verify/steps.ts'
import { defined } from '../support/fixtures.ts'

/**
 * A step's data or its error, whichever it has.
 * @param result - The result.
 * @returns A step's data or its error, whichever it has.
 */
function outcome(result: Readonly<StepResult>) {
  return 'data' in result ? { data: result.data } : { error: result.error }
}

const ctx = { signal: new AbortController().signal }

/**
 * The ToolError requireSteps refuses `results` with.
 * @param results - The results.
 * @returns The ToolError requireSteps refuses `results` with.
 */
function refusal(results: readonly Readonly<StepResult>[]): ToolError {
  try {
    requireSteps(results, 'VERIFY_FAILED')
  } catch (thrown) {
    if (thrown instanceof ToolError) return thrown
  }
  throw new Error('the steps passed')
}

it('a step runner keeps every step, so one failure stops none of the rest, and names the failed', async () => {
  const { results, step } = stepRunner(ctx)
  expect(await step('format', () => 'formatted')).toBe(true)
  expect(
    await step('lint', () => {
      throw new ToolError('LINT_FAILED', 'two problems', ['a', 'b'])
    }),
  ).toBe(false)
  expect(
    await step('links', () => {
      throw new Error('broken')
    }),
  ).toBe(false)
  expect(results.every((r) => typeof r.seconds === 'number')).toBe(true)
  expect(
    results.map((r) => ({
      step: r.step,
      ok: r.ok,
      ...outcome(r),
    })),
  ).toEqual([
    { step: 'format', ok: true, data: 'formatted' },
    {
      step: 'lint',
      ok: false,
      error: {
        code: 'LINT_FAILED',
        message: 'two problems',
        details: ['a', 'b'],
        retryable: false,
      },
    },
    { step: 'links', ok: false, error: 'Error: broken' },
  ])
  const error = refusal(results)
  expect(error.message).toMatch(/^1 of 3 steps passed; FAIL lint, links; ok format/u)
  expect(error.message).toContain('FAIL lint: LINT_FAILED: two problems')
  // A failure renders as its verdict's text, each failed step with its error.
  expect(renderError(error)).toContain('FAIL links: Error: broken')
  expect(error.details).toMatchObject({ verdict: { outcome: 'failed' }, steps: results })
})

it('a passing runner carries its verdict, every step a case', async () => {
  const { results, step } = stepRunner(ctx)
  await step('format', () => null)
  expect(requireSteps(results, 'VERIFY_FAILED')).toMatchObject({
    verdict: { outcome: 'passed', line: '1 of 1 steps passed; ok format' },
    cases: [{ name: 'format', ok: true }],
  })
})

it('a step whose result carries a failed verdict fails, one of nothing ran stands, and no step is nothing ran', async () => {
  const { results, step } = stepRunner(ctx)
  const run = (ok: boolean) => ({ noun: 'level', cases: [{ name: 'crypt', ok }] })
  const empty = { noun: 'level', cases: [], nothingToRun: 'the change reaches no level' }
  expect(await step('levels', () => verdictData(verdictOf(run(false)), run(false).cases))).toBe(
    false,
  )
  expect(await step('docs', () => verdictData(verdictOf(empty), []))).toBe(true)
  expect(refusal(results).message).toMatch(/^1 of 2 steps passed; FAIL levels; ok docs/u)
  expect(refusal(results).message).toContain('FAIL levels: STEP_FAILED: 0 of 1 levels passed')
  // A verify in which no step ran is nothing ran, never a pass.
  expect(refusal([]).details).toMatchObject({ verdict: { outcome: 'nothing ran' } })
})

it("branches run together, each step timed, and keep their results in the branches' order", async () => {
  const { results, step, together } = stepRunner(ctx)
  await step('format', () => null)
  const order: string[] = []
  // The first branch's step ends only once the second branch has: run in turn, they would hang
  const second = Promise.withResolvers<void>()
  await together([
    async (branch) => {
      await branch('lint', async () => {
        await Bun.sleep(150)
        await second.promise
        order.push('lint')
      })
      await branch('tool_tests', () => {
        throw new ToolError('TESTS_FAILED', 'one failed')
      })
    },
    async (branch) => {
      await branch('import', () => order.push('import'))
      await branch('tests', () => order.push('tests'))
      second.resolve()
    },
  ])
  // The second branch finished first, and the two overlapped.
  expect(order).toEqual(['import', 'tests', 'lint'])
  expect(results.map((r) => r.step)).toEqual(['format', 'lint', 'tool_tests', 'import', 'tests'])
  expect(defined(results[1]).seconds).toBeGreaterThanOrEqual(0.1)
  expect(refusal(results).message).toMatch(/^4 of 5 steps passed; FAIL tool_tests/u)
})
