// The wall-time cap of one GUT test function: test stops a run whose test function runs past the
// profile's tests.testBudget and fails it, naming the function; quicker ones may take longer together.
import '../src/operations/index.ts'
import { expect, test } from 'vitest'

import { execute } from '../src/core/operations.ts'
import { runningTest } from '../src/operations/test-cap.ts'
import { fakeEngine } from './fake-engine.ts'
import { isolation, useFixtures } from './fixtures.ts'

const setup = useFixtures()

test('GUT runs the test function it last started, or a script before its first, until a summary', () => {
  const heading = '\n\nres://tests/net/a_test.gd\n'
  expect(runningTest('Godot Engine v4.7\n')).toBeUndefined()
  expect(runningTest(heading)).toMatchObject({
    file: 'tests/net/a_test.gd',
    name: "a_test's before_all",
  })
  const first = runningTest(`${heading}* test_one\n  a line it logs\n`)
  const second = runningTest(`${heading}* test_one\n  a line it logs\n* test_two\n`)
  expect(first).toMatchObject({ file: 'tests/net/a_test.gd', name: 'a_test.test_one' })
  expect(second).toMatchObject({ file: 'tests/net/a_test.gd', name: 'a_test.test_two' })
  expect(second?.marker).not.toBe(first?.marker)
  expect(runningTest(`${heading}* test_one\n1/1 passed.\n`)).toBeUndefined()
  expect(runningTest(`${heading}* test_one\n= Run Summary\n`)).toBeUndefined()
  expect(runningTest('\n\nres://tests/b_test.gd.Inner\n* test_x<parameterized>\n')).toMatchObject({
    file: 'tests/b_test.gd',
    name: 'b_test.Inner.test_x',
  })
})

test.skipIf(!isolation)(
  'a test function past the profile tests.testBudget fails the run, named; quicker ones may sum past it',
  async () => {
    const f = setup({
      'project.godot': '[application]\n',
      'addons/gut/gut_cmdln.gd': 'extends SceneTree\n',
      'tests/fine_test.gd': 'extends GutTest\n',
      'tests/paced_test.gd': 'extends GutTest\n',
      'tests/slow_test.gd': 'extends GutTest\n',
      'godot-dev.json': JSON.stringify({ version: 1, devShell: 'none', tests: { testBudget: 1 } }),
    })
    process.env['GODOT'] = fakeEngine(f.ws.root)
    try {
      // Two tests of 0.7 s and 0.7 s after them, each under the 1 s cap.
      const paced = await execute('test', { names: ['paced', 'fine'] }, f.ws.root)
      expect(paced.data).toMatchObject({ passed: 2 })
      const started = Date.now()
      const slow = await execute('test', { names: ['fine', 'slow'] }, f.ws.root)
      expect(slow.error?.code).toBe('TESTS_FAILED')
      expect(slow.error?.message).toContain(
        'slow_test.test_slow: ran past the 1 s cap of a test function',
      )
      expect(slow.error?.message).toContain(
        'fine_test: no verdict, as the run was stopped at slow_test.test_slow',
      )
      expect(slow.error?.details).toMatchObject({
        problem: 'slow_test.test_slow ran past the 1 s cap of a test function (tests.testBudget)',
      })
      // Stopped at the cap, not when the stand-in's 30 s sleep or the whole run's limit ends.
      expect(Date.now() - started).toBeLessThan(15_000)
    } finally {
      delete process.env['GODOT']
    }
  },
  60_000,
)
