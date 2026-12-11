// merge's judge of its checks: a check that fails on the branch carries the verdict so far, beside
// its own details.
import { ToolError } from '@benfeather-skills/engine-runtime'
import { expect, it } from 'vitest'

import { checksJudge } from '../../../src/extensions/merge/merge-judge.ts'

/**
 * What judging a check that throws `error`, after one that passed, throws.
 * @param error - The error.
 * @returns What judging a check that throws `error`, after one that passed, throws.
 */
async function failed(error: ToolError) {
  const judge = checksJudge()
  await judge.judged('gate', async () => 1)
  try {
    return await judge.judged('tests', async () => {
      throw error
    })
  } catch (thrown) {
    return thrown
  }
}

it("a failed check's details that are no object are kept under details, beside the verdict", async () => {
  const thrown = await failed(new ToolError('TESTS_FAILED', 'two failed\nlog follows', ['a', 'b']))
  expect(thrown).toMatchObject({
    code: 'TESTS_FAILED',
    details: { details: ['a', 'b'], cases: [{ ok: true }, { ok: false }] },
  })
})

it("the failed case's point is the error's first line", async () => {
  const thrown = await failed(new ToolError('TESTS_FAILED', 'two failed\nlog follows'))
  expect(JSON.stringify(thrown instanceof ToolError ? thrown.details : null)).toContain(
    'TESTS_FAILED: two failed"',
  )
})
