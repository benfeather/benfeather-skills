import { expect, it } from 'vitest'

import { importedRifle, instances, original, project, root3D } from '../support/text-project.ts'

it.each([
  ['self', './level.tscn', {}],
  [
    'transitive',
    'new.tscn',
    {
      'new.tscn': instances('parts/middle.tscn'),
      'parts/middle.tscn': instances('../level.tscn'),
    },
  ],
  [
    'resource',
    'new.tscn',
    {
      'new.tscn': instances('res://parts/holder.tscn'),
      'parts/holder.tscn': instances('res://parts/kit.tres').replace('PackedScene', 'Resource'),
      'parts/kit.tres':
        '[gd_resource type="Resource" format=3]\n[ext_resource type="PackedScene" path="res://level.tscn" id="1_level"]\n[resource]\nscene = ExtResource("1_level")\n',
    },
  ],
])('refuses a %s dependency cycle before writing', async (_type, target, files) => {
  const repo = project(files)
  expect((await repo.replace(target)).error?.code).toBe('SCENE_CYCLE')
  expect(repo.contents()).toBe(original)
})

it('follows scripts and other non-resource files as leaves', async () => {
  const script = '[ext_resource type="Script" path="res://parts/gun.gd" id="2_gun"]\n'
  const repo = project({
    'new.tscn': root3D.replace('format=3]\n', 'format=3]\n' + script),
    'parts/gun.gd': 'extends Node3D\n',
  })
  expect((await repo.replace()).error).toBeNull()
})

it('accepts an imported target as a leaf and carries its importer UID', async () => {
  const repo = project(importedRifle)
  const result = await repo.replace('rifle.glb')
  expect(result.error).toBeNull()
  expect(result.data).toMatchObject({ lost: 'unknown', transform: 'unknown' })
  expect(result.data).not.toHaveProperty('cycleCheck')
  expect(repo.contents()).toContain('uid="uid://rifle" path="res://rifle.glb"')
})

it.each([
  ['new.tscn', 'parts/missing.tscn', { 'new.tscn': instances('res://parts/missing.tscn') }],
  [
    'new.tscn',
    'parts/missing.glb',
    {
      'new.tscn': instances('res://parts/missing.glb'),
      'parts/missing.glb.import': importedRifle['rifle.glb.import'],
    },
  ],
  ['new.scn', 'new.scn', { 'new.scn': 'RSCC' }],
  [
    'new.tscn',
    'parts/kit.res',
    { 'new.tscn': instances('res://parts/kit.res'), 'parts/kit.res': 'RSRC' },
  ],
  [
    'new.tscn',
    'parts/opaque.scn',
    { 'new.tscn': instances('res://parts/opaque.scn'), 'parts/opaque.scn': 'RSCC' },
  ],
])('refuses %s when the cycle check cannot read %s', async (target, unreadable, files) => {
  const repo = project(files)
  const { error } = await repo.replace(target)
  expect(error?.code).toBe('SCENE_CYCLE_UNVERIFIED')
  expect(error?.message).toContain(unreadable)
  expect(repo.contents()).toBe(original)
})
