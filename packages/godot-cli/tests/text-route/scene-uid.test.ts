import { expect, it } from 'vitest'

import { sceneUid } from '../../src/text-route/scene-uid.ts'

it("reads a scene's uid from its header or its .import file", () => {
  const header = '[gd_scene format=3 uid="uid://rifle"]\n\n[node name="Rifle" type="Node3D"]\n'
  expect(sceneUid(header, null)).toBe('uid://rifle')
  expect(sceneUid(null, '[remap]\n\nimporter="scene"\nuid="uid://model"\n')).toBe('uid://model')
  expect(sceneUid(null, null)).toBeNull()
})
