import { ToolError } from 'dev-runtime'
import { expect, it } from 'vitest'

import { stepRunner, stepsTally, type StepResult } from '../../src/verify/steps.ts'
import { defined } from '../support/fixtures.ts'

/** A step's data or its error, whichever it has. */
function outcome(result: Readonly<StepResult>) {
  return 'data' in result ? { data: result.data } : { error: result.error }
}

const ctx = { ws: undefined as never, env: {}, signal: new AbortController().signal }

it('a step runner keeps every step, so one failure stops none of the rest, and names the failed', async () => {
  const { results, step, failed } = stepRunner(ctx)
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
  expect(() => {
    failed('VERIFY_FAILED')
  }).toThrow('Failed: lint, links')
})

it('a passing runner throws nothing, and the tally reads steps from a pass or a failure', async () => {
  const { results, step, failed } = stepRunner(ctx)
  await step('format', () => null)
  expect(() => {
    failed('VERIFY_FAILED')
  }).not.toThrow()
  expect(
    stepsTally({ ok: true, data: { verdict: 'PASS', steps: results }, error: null }),
  ).toContain('format')
  expect(stepsTally({ ok: true, data: results, error: null })).toContain('format')
  const error = { code: 'VERIFY_FAILED', message: '', details: results, retryable: false }
  expect(stepsTally({ ok: false, data: null, error })).toContain('format')
  expect(stepsTally({ ok: true, data: [], error: null })).toBeNull()
})

it("branches run together, each step timed, and keep their results in the branches' order", async () => {
  const { results, step, together, failed } = stepRunner(ctx)
  await step('format', () => null)
  const order: string[] = []
  const slow = async (name: string, ms: number) => {
    await Bun.sleep(ms)
    order.push(name)
  }
  const started = performance.now()
  await together([
    async (branch) => {
      await branch('lint', () => slow('lint', 150))
      await branch('tool_tests', () => {
        throw new ToolError('TESTS_FAILED', 'one failed')
      })
    },
    async (branch) => {
      await branch('import', () => slow('import', 20))
      await branch('tests', () => slow('tests', 20))
    },
  ])
  // The second branch finished first, and the two overlapped.
  expect(order).toEqual(['import', 'tests', 'lint'])
  expect(performance.now() - started).toBeLessThan(300)
  expect(results.map((r) => r.step)).toEqual(['format', 'lint', 'tool_tests', 'import', 'tests'])
  expect(defined(results[1]).seconds).toBeGreaterThanOrEqual(0.1)
  expect(() => {
    failed('VERIFY_FAILED')
  }).toThrow('Failed: tool_tests')
})
