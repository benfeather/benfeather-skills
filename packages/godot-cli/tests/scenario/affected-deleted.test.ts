// Which checks a deleted file affects: those whose run loaded it before the change (#454).

import { git } from '@benfeather-skills/engine-runtime'
import { expect, it } from 'vitest'
import { z } from 'zod'

import { execute } from '../../src/core/operations.ts'
import { loadOperations } from '../../src/registry.ts'
import { useFixtures } from '../support/fixtures.ts'

await loadOperations()

const setup = useFixtures()
const recipe = { args: [], alone: false, early: 0, late: null, lateWait: 1 }

/** Two checks: hive's script loads a hall whose scene names the wall's image; nest loads neither. */
const project = {
  'project.godot': '[autoload]\nLobby="*res://game/lobby.gd"\n',
  'game/lobby.gd': 'extends Node\n',
  'game/old.gd': 'extends Node\n',
  'notes.md': '# Notes\n',
  'levels/hall.tscn':
    '[gd_scene format=3]\n\n[ext_resource type="Texture2D" path="res://art/wall.png" id="1"]\n',
  'art/wall.png': 'png',
  'art/wall.png.import': '[remap]\n',
  'tests/scenarios/drive.gd': 'extends SceneTree\n',
  'tests/scenarios/hive.gd': 'extends Node\nconst Hall := preload("res://levels/hall.tscn")\n',
  'tests/scenarios/nest.gd': 'extends Node\n',
  'tests/scenarios/recipes.json': JSON.stringify({
    hive: { ...recipe, script: 'tests/scenarios/hive.gd' },
    nest: { ...recipe, script: 'tests/scenarios/nest.gd' },
  }),
}

/**
 * What scenario affected and scenario run --changed plan say of the fixture's change.
 * @param root - The root folder.
 * @returns What scenario affected and scenario run.
 */
async function affectedBy(root: string) {
  const affected = await execute('scenario affected', { changed: true }, root)
  const plans = await execute('scenario run', { changed: true, plan: true }, root)
  const planned = z
    .array(z.looseObject({ name: z.string() }))
    .optional()
    .parse(plans.data)
    ?.map((plan) => plan.name)
  return { data: z.record(z.string(), z.unknown()).parse(affected.data), planned }
}

it('a deleted asset a scene named affects only the check whose run loaded it before', async () => {
  const f = setup(project)
  git(f.ws.root, ['rm', '-q', 'art/wall.png', 'art/wall.png.import'])
  const { data, planned } = await affectedBy(f.ws.root)
  expect(data).toMatchObject({
    names: 'hive',
    scenarios: [{ name: 'hive', files: ['art/wall.png', 'art/wall.png.import'], why: ['loads'] }],
    noScenario: [],
  })
  expect(planned).toEqual(['hive'])
})

it("a deleted sidecar affects the check that loaded its source's file", async () => {
  const f = setup(project)
  git(f.ws.root, ['rm', '-q', 'art/wall.png.import'])
  const { data } = await affectedBy(f.ws.root)
  expect(data).toMatchObject({
    names: 'hive',
    scenarios: [{ name: 'hive', files: ['art/wall.png.import'], why: ['loads'] }],
  })
})

it('a deleted script nothing named affects no check, saying so, and scenario run plays none', async () => {
  const f = setup(project)
  git(f.ws.root, ['rm', '-q', 'game/old.gd', 'notes.md'])
  const { data } = await affectedBy(f.ws.root)
  expect(data).toMatchObject({
    names: '',
    noScenario: ['game/old.gd', 'notes.md'],
    note: 'Godot loads none of: notes.md; game/old.gd was deleted, and no remaining file referenced it before the change; change a file it loads, or name what to run',
  })
  const none = await execute('scenario run', { changed: true }, f.ws.root)
  expect(none).toMatchObject({ ok: true, data: { runs: [], verdict: { outcome: 'nothing ran' } } })
})

it('a moved asset still affects every check', async () => {
  const f = setup(project)
  git(f.ws.root, ['mv', 'art/wall.png', 'art/brick.png'])
  git(f.ws.root, ['mv', 'art/wall.png.import', 'art/brick.png.import'])
  const { data, planned } = await affectedBy(f.ws.root)
  expect(data['names']).toBe('hive nest')
  expect(data['note']).toMatch(/art\/wall\.png was moved to art\/brick\.png/u)
  expect(planned).toEqual(['hive', 'nest'])
})
