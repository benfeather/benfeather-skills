// What scenario run refuses before it plays: no scenarios set up, the runner as a driver, one crowded --alone.
import { expect, it } from 'vitest'

import { execute } from '../../src/core/operations.ts'
import { loadOperations } from '../../src/registry.ts'
import { useFixtures } from '../support/fixtures.ts'

await loadOperations()

const setup = useFixtures()

const recipe = { args: [], early: 0, late: null, lateWait: 1, script: 'tests/scenarios/a.gd' }
const profile = {
  version: 1,
  devShell: 'none',
  scenarios: { manifest: 'tests/scenarios/recipes.json', runner: 'tests/scenarios/drive.gd' },
}

/**
 * A project with a pair recipe, its profile set up for scenarios or not.
 *
 * @param configured - Whether the profile names the manifest and runner.
 * @returns Its checkout's root.
 */
function project(configured: boolean): string {
  return setup({
    'project.godot': '[application]\n',
    'tests/scenarios/drive.gd': 'extends SceneTree\n',
    'tests/scenarios/a.gd': 'extends Node\n',
    'tests/scenarios/recipes.json': JSON.stringify({ pair: { ...recipe, alone: false } }),
    'godot-cli.json': JSON.stringify(configured ? profile : { version: 1, devShell: 'none' }),
  }).ws.root
}

const plan = async (root: string, names: readonly string[], input: object = {}) =>
  (await execute('scenario run', { names, plan: true, ...input }, root)).error

it('a project whose profile sets up no scenarios is told to', async () => {
  expect((await plan(project(false), ['tests/scenarios/a.gd']))?.code).toBe(
    'FEATURE_NOT_CONFIGURED',
  )
})

it('the runner is no driver', async () => {
  const refused = await plan(project(true), ['tests/scenarios/drive.gd'])
  expect(refused).toMatchObject({ code: 'SCENARIO_NOT_FOUND' })
  expect(refused?.message).toContain('is the runner')
})

it('--alone over one scenario that plays with others names it and its recipe', async () => {
  const refused = await plan(project(true), ['pair'], { alone: true })
  expect(refused?.message).toContain('pair plays with other copies (its recipe sets alone: false)')
})
