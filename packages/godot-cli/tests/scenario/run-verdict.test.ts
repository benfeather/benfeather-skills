// scenario run's verdict over what it played: a copy that ran no check fails, and so does a run
// named to play scenarios of which none played.
import { chmodSync } from 'node:fs'
import { join } from 'node:path'

import { ownEnv } from '@benfeather-skills/engine-runtime'
import { expect, it } from 'vitest'

import { execute } from '../../src/core/operations.ts'
import { loadOperations } from '../../src/registry.ts'
import { defined, inNamespace, useFixtures } from '../support/fixtures.ts'

await loadOperations()

const setup = useFixtures()

/**
 * A fixture with one check a host plays alone, and an empty suite.
 * @returns A fixture with one check a host plays alone, and an empty suite.
 */
function project() {
  const recipe = { args: [], alone: true, early: 0, late: null, lateWait: 1 }
  return setup({
    'project.godot': '[application]\n',
    'tests/scenarios/drive.gd': 'extends SceneTree\n',
    'tests/scenarios/a.gd': 'extends Node\n',
    'tests/scenarios/recipes.json': JSON.stringify({
      check: { ...recipe, script: 'tests/scenarios/a.gd' },
    }),
    'godot-cli.json': JSON.stringify({
      version: 1,
      devShell: 'none',
      scenarios: {
        manifest: 'tests/scenarios/recipes.json',
        runner: 'tests/scenarios/drive.gd',
        suites: { empty: [] },
      },
    }),
  })
}

it('a run named to play scenarios of which none played fails as nothing ran', async () => {
  const f = project()
  const result = await execute('scenario run', { names: ['empty'] }, f.ws.root)
  expect(result.error?.code).toBe('SCENARIOS_FAILED')
  expect(result.error?.message).toMatch(/^nothing ran/u)
})

inNamespace('a copy that reports 0 checks fails its run: no check ran', async () => {
  const f = project()
  f.write('.tmp/godot', '#!/bin/sh\necho "Scenario: 0 checks, 0 failures"\n')
  chmodSync(join(f.ws.root, '.tmp/godot'), 0o755)
  ownEnv()['GODOT'] = join(f.ws.root, '.tmp/godot')
  try {
    const result = await execute('scenario run', { names: ['check'] }, f.ws.root)
    expect(result.error?.code).toBe('SCENARIOS_FAILED')
    expect(defined(result.error).message).toContain('FAIL check')
    expect(defined(result.error).message).toContain('no check ran')
  } finally {
    delete ownEnv()['GODOT']
  }
})
