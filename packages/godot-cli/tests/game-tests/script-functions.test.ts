// The test functions a script has, its own and those it inherits from base scripts in the project.
import { expect, it } from 'vitest'

import { scriptFunctions } from '../../src/game-tests/script-functions.ts'
import { useFixtures } from '../support/fixtures.ts'

const setup = useFixtures()

/**
 * A script extending `base`, declaring `functions`, with `head` above its extends.
 * @param base - The base.
 * @param functions - The functions.
 * @param head - The head.
 * @returns A script extending `base`, declaring `functions`, with `head` above its extends.
 */
const script = (base: string, functions: readonly string[], head = '') =>
  `${head}extends ${base}\n${functions.map((name) => `\nfunc ${name}():\n\tpass\n`).join('')}`

it('a script has the test functions it declares, and none of its helpers', () => {
  const f = setup({
    'tests/own_test.gd': `${script('GutTest', ['test_a'])}\nfunc helper():\n\tpass\n`,
  })
  expect(scriptFunctions(f.ws)('tests/own_test.gd')).toEqual(['test_a'])
})

it('inherits from a base named by res:// path, by relative path and by class_name, transitively', () => {
  const f = setup({
    'tests/base/root_base.gd': script('GutTest', ['test_root'], 'class_name RootBase\n'),
    'tests/base/mid_base.gd': script('RootBase', ['test_mid']),
    'tests/base/near_base.gd': script('"res://tests/base/mid_base.gd"', ['test_near']),
    'tests/leaf_test.gd': script('"base/near_base.gd"', ['test_leaf']),
  })
  const functions = scriptFunctions(f.ws)('tests/leaf_test.gd')
  expect(functions[0]).toBe('test_leaf')
  expect(functions).toEqual(expect.arrayContaining(['test_near', 'test_mid', 'test_root']))
})

it("an inner class's base counts, as GUT runs the inner class's tests", () => {
  const f = setup({
    'tests/shared.gd': script('GutTest', ['test_shared']),
    'tests/outer_test.gd': `${script('GutTest', [])}\nclass TestInner extends "shared.gd":\n\tpass\n`,
  })
  expect(scriptFunctions(f.ws)('tests/outer_test.gd')).toContain('test_shared')
})

it('a cycle of extends ends, each script giving its own functions', () => {
  const f = setup({
    'tests/a_test.gd': script('"b_test.gd"', ['test_a']),
    'tests/b_test.gd': script('"a_test.gd"', ['test_b']),
  })
  expect(scriptFunctions(f.ws)('tests/a_test.gd')).toEqual(['test_a', 'test_b'])
})

it('a base two scripts share is read once, for both', () => {
  const f = setup({
    'tests/shared.gd': script('GutTest', ['test_shared']),
    'tests/a_test.gd': script('"shared.gd"', ['test_a']),
    'tests/b_test.gd': script('"shared.gd"', ['test_b']),
  })
  const functionsOf = scriptFunctions(f.ws)
  expect(functionsOf('tests/a_test.gd')).toEqual(['test_a', 'test_shared'])
  expect(functionsOf('tests/b_test.gd')).toEqual(['test_b', 'test_shared'])
})

it('a base outside the project, by uid, missing, or of an unknown class adds nothing', () => {
  const f = setup({
    'tests/uid_test.gd': script('"uid://b2k7x"', ['test_uid']),
    'tests/out_test.gd': script('"res://../elsewhere.gd"', ['test_out']),
    'tests/gone_test.gd': script('"gone_base.gd"', ['test_gone']),
    'tests/unknown_test.gd': script('NoSuchClass', ['test_unknown']),
  })
  const functionsOf = scriptFunctions(f.ws)
  expect(functionsOf('tests/uid_test.gd')).toEqual(['test_uid'])
  expect(functionsOf('tests/out_test.gd')).toEqual(['test_out'])
  expect(functionsOf('tests/gone_test.gd')).toEqual(['test_gone'])
  expect(functionsOf('tests/unknown_test.gd')).toEqual(['test_unknown'])
})
