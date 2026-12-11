// A gate that runs Godot: its engine steps after the import cache, and the scenarios it names.
import { chmodSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, expect, vi } from 'vitest'

import { execute, z } from '../../src/core/operations.ts'
import { loadOperations } from '../../src/registry.ts'
import { inNamespace, useFixtures } from '../support/fixtures.ts'

await loadOperations()

const setup = useFixtures()

afterEach(() => {
  vi.unstubAllEnvs()
})

/**
 * A project with one scenario, and a stand-in engine that prints its version and a passed check.
 *
 * @returns The fixture.
 */
function project() {
  const recipe = { args: [], alone: true, early: 0, late: null, lateWait: 1 }
  const f = setup({
    'project.godot': '[application]\n',
    'tests/scenarios/drive.gd': 'extends SceneTree\n',
    'tests/scenarios/a.gd': 'extends Node\n',
    'tests/scenarios/recipes.json': JSON.stringify({
      check: { ...recipe, script: 'tests/scenarios/a.gd' },
    }),
    'godot-cli.json': JSON.stringify({
      version: 1,
      devShell: 'none',
      scenarios: { manifest: 'tests/scenarios/recipes.json', runner: 'tests/scenarios/drive.gd' },
    }),
  })
  f.write(
    '.tmp/godot',
    '#!/bin/sh\ncase "$*" in *--version*) echo 4.7.0.stable; exit 0 ;; esac\necho "Scenario: 1 checks, 0 failures"\n',
  )
  chmodSync(join(f.ws.root, '.tmp/godot'), 0o755)
  vi.stubEnv('GODOT', join(f.ws.root, '.tmp/godot'))
  return f
}

/**
 * The names of the steps a gate's result lists.
 *
 * @param result - The gate's result.
 * @returns Each step's name.
 */
function stepNames(result: Awaited<ReturnType<typeof execute>>): string[] {
  const holder = result.error === null ? result.data : result.error.details
  return z
    .object({ steps: z.array(z.object({ step: z.string() })) })
    .parse(holder)
    .steps.map(({ step }) => step)
}

inNamespace('a gate with Godot runs its engine steps and the scenarios it names', async () => {
  const f = project()
  const result = await execute('verify', { scenarios: ['check'] }, f.ws.root)
  expect(stepNames(result)).toEqual(
    expect.arrayContaining(['import_cache', 'import', 'types', 'bare_load', 'scenarios']),
  )
})
