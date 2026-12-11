// The test files test --test picks: those with a matching function, or a refusal naming those
// there are.
import { expect, it } from 'vitest'

import { chosenTests } from '../../src/game-tests/test-functions.ts'
import { useFixtures } from '../support/fixtures.ts'

const setup = useFixtures()

/**
 * A GUT test file declaring `functions`.
 * @param functions - The functions.
 * @returns A GUT test file declaring `functions`.
 */
const testFile = (functions: readonly string[]) =>
  `extends GutTest\n${functions.map((name) => `\nfunc ${name}():\n\tpass\n`).join('')}`

it('adds how it picked to the note the run already has', () => {
  const f = setup({ 'tests/a_test.gd': testFile(['test_one']) })
  const chosen = chosenTests(f.ws, ['tests/a_test.gd'], {
    note: 'ran the 1 test the change reaches',
    testFunction: 'one',
  })
  expect(chosen.note).toMatch(/^ran the 1 test the change reaches; ran the test functions /u)
})

it('refuses a name no file has, naming none when the files have no test functions', () => {
  const f = setup({ 'tests/a_test.gd': testFile([]) })
  expect(() => chosenTests(f.ws, ['tests/a_test.gd'], { testFunction: 'one' })).toThrow(
    'they have: none.',
  )
})

it('names the first of many functions in a refusal and counts the rest', () => {
  const many = Array.from({ length: 50 }, (_, i) => `test_${i}`)
  const f = setup({ 'tests/a_test.gd': testFile(many) })
  const refusal = (): unknown => chosenTests(f.ws, ['tests/a_test.gd'], { testFunction: 'nope' })
  expect(refusal).toThrow(/a_test\.test_0, .* more\.$/u)
  expect(refusal).not.toThrow('a_test.test_49')
})
