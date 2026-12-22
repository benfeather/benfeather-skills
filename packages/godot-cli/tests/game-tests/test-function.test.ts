// test --test: one test function, by GUT's -gunit_test_name, on the stand-in engine (fake-engine.ts).
import { ownEnv } from '@benfeather-skills/engine-runtime'
import { expect, it } from 'vitest'
import { z } from 'zod'

import { parseArguments } from '../../src/core/command.ts'
import { execute, operations } from '../../src/core/operations.ts'
import { loadOperations } from '../../src/registry.ts'
import { loggedEngine } from '../support/fake-engine.ts'
import { defined, inIsolation, useFixtures, testLimitMs } from '../support/fixtures.ts'
import { caseNames } from '../support/gut-run.ts'

await loadOperations()

const setup = useFixtures()

/**
 * A GUT test file declaring `functions`.
 * @returns A GUT test file declaring `functions`.
 */
const testFile = (...functions: readonly string[]) =>
  `extends GutTest\n${functions.map((name) => `\nfunc ${name}():\n\tpass\n`).join('')}`

/**
 * A fixture of two test files with the logged stand-in engine as GODOT.
 * @returns A fixture of two test files with the logged stand-in engine as GODOT.
 */
function withTests() {
  const f = setup({
    'project.godot': '[application]\n',
    'addons/gut/gut_cmdln.gd': 'extends SceneTree\n',
    'tests/fine_test.gd': testFile('test_one', 'test_two'),
    'tests/fail_test.gd': testFile('test_holds', 'test_breaks'),
  })
  const engine = loggedEngine(f.ws.root)
  ownEnv()['GODOT'] = engine.path
  return { f, gutRuns: engine.gutRuns }
}

it('--test is a flag of test, before its --', () => {
  const input = parseArguments(defined(operations.get('test')), ['fine', '--test', 'test_one'])
  expect(input).toMatchObject({ names: ['fine'], test: 'test_one' })
})

inIsolation(
  'runs the matching function of the files that declare one, passing its name to GUT',
  async () => {
    const { f, gutRuns } = withTests()
    const run = await execute('test', { test: 'test_holds' }, f.ws.root)
    expect(run.error).toBeNull()
    expect(caseNames(run.data, true)).toEqual(['fail_test'])
    expect(z.looseObject({ note: z.string() }).parse(run.data).note).toContain('test_holds')
    expect(gutRuns().join('\n')).toContain('-gunit_test_name=test_holds')
    expect(gutRuns().join('\n')).not.toContain('fine_test.gd')
  },
  testLimitMs,
)

inIsolation(
  'runs a file whose matching function is inherited from a base script',
  async () => {
    const { f, gutRuns } = withTests()
    f.write('tests/base/shared_base.gd', testFile('test_one'))
    f.write('tests/heir_test.gd', 'extends "base/shared_base.gd"\n')
    const run = await execute('test', { names: ['heir'], test: 'test_one' }, f.ws.root)
    expect(run.error).toBeNull()
    expect(caseNames(run.data, true)).toEqual(['heir_test'])
    expect(gutRuns().join('\n')).toContain('heir_test.gd')
  },
  testLimitMs,
)

inIsolation(
  'a name no function of the files matches fails before any run, naming the functions there are',
  async () => {
    const { f, gutRuns } = withTests()
    const run = await execute('test', { names: ['fine'], test: 'test_nope' }, f.ws.root)
    expect(run.error?.code).toBe('NO_TESTS')
    expect(run.error?.message).toContain('fine_test.test_one')
    expect(run.error?.message).not.toContain('fail_test')
    expect(gutRuns()).toEqual([])
  },
  testLimitMs,
)

inIsolation(
  "a failed function's replay names it",
  async () => {
    const { f } = withTests()
    const run = await execute('test', { names: ['fail'] }, f.ws.root)
    expect(run.error?.message).toContain('godot-cli test fail_test --test test_breaks')
  },
  testLimitMs,
)

it("--test is refused beside the profile's tests.command, which runs its own tests", async () => {
  const { f } = withTests()
  const tests = { command: ['echo', '{names}'] }
  f.write('godot-cli.json', JSON.stringify({ version: 1, devShell: 'none', tests }))
  const run = await execute('test', { test: 'test_one' }, f.ws.root)
  expect(run.error?.code).toBe('INVALID_ARGUMENT')
  expect(run.error?.message).toContain('tests.command')
})
