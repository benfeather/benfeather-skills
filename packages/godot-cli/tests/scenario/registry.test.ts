import { afterEach, expect, it } from 'vitest'

import { HELPER_MARK, unregisteredScenarios } from '../../src/scenario/registry.ts'
import { fixture } from '../support/fixtures.ts'

const fixtures: ReturnType<typeof fixture>[] = []
afterEach(() => {
  for (const f of fixtures.splice(0)) f.close()
})

const recipe = { args: [], alone: true, early: 0, late: null, lateWait: 120 }
const driver = 'extends "res://tests/scenarios/scenario.gd"\n## Plays something.\n'

it('a scenario script with neither a recipe nor the helper mark is reported', () => {
  const f = fixture({
    'tests/scenarios/recipes.json': JSON.stringify({
      named: { ...recipe, script: 'tests/scenarios/named.gd' },
    }),
    'tests/scenarios/drive.gd': 'extends SceneTree\n',
    'tests/scenarios/named.gd': driver,
    'tests/scenarios/helper.gd': `extends RefCounted\n${HELPER_MARK}\n## Helps.\n`,
    'tests/scenarios/helper_test.gd': 'extends GutTest\n',
    'tests/scenarios/stray.gd': driver,
  })
  fixtures.push(f)
  const problems = unregisteredScenarios(f.ws)
  expect(problems).toHaveLength(1)
  expect(problems[0]).toContain('tests/scenarios/stray.gd')
})

it('the helper mark counts only on a line of its own', () => {
  const f = fixture({
    'tests/scenarios/recipes.json': '{}',
    'tests/scenarios/mentions.gd': `${driver}## Not ${HELPER_MARK}, just mentions it.\n`,
  })
  fixtures.push(f)
  expect(unregisteredScenarios(f.ws)).toHaveLength(1)
})

it('a profile that sets up no scenarios has none unregistered', () => {
  const f = fixture({
    'godot-cli.json': JSON.stringify({ version: 1, devShell: 'none' }),
    'tests/scenarios/stray.gd': driver,
  })
  fixtures.push(f)
  expect(unregisteredScenarios(f.ws)).toEqual([])
})
