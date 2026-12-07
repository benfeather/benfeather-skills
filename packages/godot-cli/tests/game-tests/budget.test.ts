// The wall-time cap of one GUT test function: test stops a run whose test function runs past the
// profile's tests.testBudget and fails it, naming the function; quicker ones may take longer together.
import '../../src/registry.ts'
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { expect, it } from 'vitest'

import { execute } from '../../src/core/operations.ts'
import { capWatch, printedVerdicts, runningTest } from '../../src/game-tests/cap.ts'
import { testLimit } from '../../src/game-tests/run.ts'
import { fakeEngine } from '../support/fake-engine.ts'
import { useFixtures } from '../support/fixtures.ts'
import { passedTests } from '../support/gut-run.ts'
import { inNamespace } from '../support/linux.ts'

const setup = useFixtures()

it('GUT runs the test function it last started, or a script before its first, until a summary', () => {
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

it("GUT's printed summaries give each file's tests run and passed, an inner class's added", () => {
  const text =
    '\n\nres://tests/a_test.gd\n* test_one\n2/2 passed.\n\nres://tests/a_test.gd.Inner\n* test_x\n0/1 passed.\n\nres://tests/b_test.gd\n* test_y\n'
  expect(printedVerdicts(text)).toEqual(new Map([['tests/a_test.gd', { ran: 3, passed: 2 }]]))
})

it('the whole run cap grows with its test files, unless CHECK_TEST_LIMIT sets it', () => {
  expect(testLimit(1)).toBe(60)
  expect(testLimit(91)).toBe(960)
  process.env['CHECK_TEST_LIMIT'] = '5'
  try {
    expect(testLimit(91)).toBe(5)
  } finally {
    delete process.env['CHECK_TEST_LIMIT']
  }
})

inNamespace(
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
      expect(paced.data).toMatchObject(passedTests(2))
      const started = Date.now()
      const slow = await execute('test', { names: ['fine', 'slow'] }, f.ws.root)
      expect(slow.error?.code).toBe('TESTS_FAILED')
      expect(slow.error?.message).toContain(
        'slow_test.test_slow: ran past the 1 s cap of a test function',
      )
      // fine ran before it, and keeps the passes GUT printed though the run wrote no report.
      expect(slow.error?.message).toMatch(/^1 of 2 tests passed; FAIL exit: [^;]+; FAIL slow_test/u)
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

it("the cap's watch reads a growing log a whole line at a time, and starts over when it shrinks", () => {
  const dir = mkdtempSync(join(tmpdir(), 'cap-'))
  try {
    const log = join(dir, 'gut.log')
    const watch = capWatch(log, 30, 600)
    expect(watch.deadline()).toBe(Infinity)
    writeFileSync(log, 'res://tests/a_test.gd\n* test_one\n')
    const first = watch.deadline()
    expect(first).toBeLessThan(Infinity)
    // A line still being written isn't a test start until its newline comes.
    appendFileSync(log, '* test_t')
    expect(watch.deadline()).toBe(first)
    appendFileSync(log, 'wo\n1/2 passed.\n')
    expect(watch.deadline()).toBe(Infinity)
    writeFileSync(log, 'res://tests/b_test.gd\n* test_b\n')
    expect(watch.deadline()).toBeLessThan(Infinity)
    expect(watch.over()).toBeUndefined()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
