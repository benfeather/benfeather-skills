// lostPaths: which of the scene's paths under a repointed node the new scene lacks.
import { expect, it } from 'vitest'

import { lostPaths } from '../../src/text-route/lost-paths.ts'

const rifle = `[gd_scene format=3 uid="uid://rifle"]

[node name="Rifle" type="Node3D"]

[node name="Barrel" type="MeshInstance3D" parent="."]
`

it('reports paths below an unavailable nested scene as unknown', () => {
  const nested = rifle + '\n[node name="Grip" parent="." instance=ExtResource("1_g")]\n'
  const lookup = { read: () => nested, resolve: () => null }
  expect(lostPaths('rifle.tscn', ['Barrel', 'Grip/Wrap', 'Stock'], lookup)).toEqual({
    lost: ['Stock'],
    unknownPaths: ['Grip/Wrap'],
  })
})
