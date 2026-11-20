import '../src/operations/index.ts'
import { afterEach, expect, it } from 'vitest'

import { execute } from '../src/core/operations.ts'
import { fixture } from './fixtures.ts'

const fixtures: ReturnType<typeof fixture>[] = []
afterEach(() => {
  for (const f of fixtures.splice(0)) f.close()
})

it('seed sweep needs a script, given or configured, and one that exists', async () => {
  const f = fixture()
  fixtures.push(f)
  expect((await execute('seed sweep', { first: 0, count: 2 }, f.ws.root)).error?.code).toBe(
    'FEATURE_NOT_CONFIGURED',
  )
  expect(
    (await execute('seed sweep', { first: 0, count: 2, script: 'missing.gd' }, f.ws.root)).error
      ?.code,
  ).toBe('FILE_NOT_FOUND')
})
