// The gate's engine steps stop at a stale import cache, which would fail each of them alike.
import { afterEach, expect } from 'vitest'

import { engineSteps } from '../../src/verify/engine.ts'
import { stepRunner } from '../../src/verify/steps.ts'
import { withProcfs } from '../support/fixtures.ts'
import { postImportEditor } from '../support/post-import-fixture.ts'

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const close of cleanup.splice(0).toReversed()) close()
})

withProcfs('an import cache the open editor owns stale stops the engine steps there', async () => {
  const { ctx } = await postImportEditor((close) => {
    cleanup.push(close)
  })
  const { results, step } = stepRunner(ctx)
  await engineSteps(ctx, step, [])
  expect(results.map(({ step: name, ok }) => [name, ok])).toEqual([['import_cache', false]])
})
