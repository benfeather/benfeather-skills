// The wall-time cap of a whole GUT run: it grows with the run's test files.
import { expect, it } from 'vitest'

import { testLimit } from '../../src/game-tests/run.ts'

it('the whole run cap grows with its test files, unless CHECK_TEST_LIMIT sets it', () => {
  expect(testLimit(1, {})).toBe(60)
  expect(testLimit(91, {})).toBe(960)
  expect(testLimit(91, { CHECK_TEST_LIMIT: '5' })).toBe(5)
})
