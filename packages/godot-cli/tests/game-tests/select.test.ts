// The test files a run's names pick.
import { expect, it } from 'vitest'

import { selectTests } from '../../src/game-tests/select.ts'
import { rootContext } from '../support/admissions.ts'
import { useFixtures } from '../support/fixtures.ts'

const setup = useFixtures()

it("picks a test file named by its whole path as by its test's name", () => {
  const f = setup({
    'tests/net/fine_test.gd': 'extends GutTest\n',
    'tests/net/fine_other_test.gd': 'extends GutTest\n',
  })
  const ctx = rootContext(f.ws)
  expect(selectTests(ctx, ['tests/net/fine_test.gd'])).toEqual(['tests/net/fine_test.gd'])
  expect(selectTests(ctx, ['fine'])).toEqual(['tests/net/fine_test.gd'])
})
