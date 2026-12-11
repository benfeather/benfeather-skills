// A gate whose steps only gave up waiting for engine slots is busy, not failed.
import { ToolError } from '@benfeather-skills/engine-runtime'
import { expect, it } from 'vitest'

import { throwIfOnlyBusy, type StepResult } from '../../src/verify/step-cases.ts'
import { stepRunner } from '../../src/verify/steps.ts'

const busy: StepResult = {
  step: 'test',
  ok: false,
  seconds: 90,
  error: {
    code: 'RESOURCE_BUSY',
    message: 'test gave up after waiting 90 s for 1 of the 8 engine slots, which bake holds.',
    details: { wants: 1, holders: [{ pid: 7, operation: 'bake' }], queued: 0 },
    retryable: true,
  },
}
const passed: StepResult = { step: 'format', ok: true, seconds: 1, data: null }

/**
 * What `throwIfOnlyBusy` throws for `results`, or undefined.
 * @param results - The results.
 * @returns What `throwIfOnlyBusy` throws for `results`, or undefined.
 */
function thrown(results: readonly Readonly<StepResult>[]): ToolError | undefined {
  try {
    throwIfOnlyBusy(results)
    return undefined
  } catch (error) {
    if (error instanceof ToolError) return error
    throw error
  }
}

it('a gate whose only failure is a step that gave up waiting fails RESOURCE_BUSY with its holders and every step', () => {
  const error = thrown([passed, busy])
  expect(error).toMatchObject({ code: 'RESOURCE_BUSY', retryable: true })
  expect(error?.message).toContain('bake holds')
  expect(error?.details).toMatchObject({ holders: [{ operation: 'bake' }], steps: [passed, busy] })
})

it('a gate with a step that failed outright stays VERIFY_FAILED', () => {
  const lint: StepResult = { step: 'lint', ok: false, seconds: 1, error: 'lint found 2 problems' }
  expect(thrown([passed, busy, lint])).toBeUndefined()
  expect(thrown([passed])).toBeUndefined()
})

it('a gate whose only failure is a step under the memory floor fails LOW_MEMORY, retryable, not VERIFY_FAILED', async () => {
  const { results, step } = stepRunner({ signal: new AbortController().signal })
  await step('format', () => null)
  await step('types', () => {
    throw new ToolError(
      'LOW_MEMORY',
      '2.29 GB of memory available, under the 4 GB an engine run needs to start.',
      { availableGB: 2.29, floorGB: 4 },
      { retryable: true },
    )
  })
  expect(thrown(results)).toMatchObject({
    code: 'LOW_MEMORY',
    retryable: true,
    details: { floorGB: 4 },
  })
})

it('a busy step with no details of its own still fails busy, with every step', () => {
  const bare: StepResult = {
    step: 'import',
    ok: false,
    seconds: 1,
    error: { code: 'RESOURCE_BUSY', message: 'Busy.', retryable: true },
  }
  expect(thrown([passed, bare])?.details).toMatchObject({ steps: [passed, bare] })
})
