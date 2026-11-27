// A script's preload closure: every project file it reaches through preloads, by any path form.
import { afterEach, expect, it } from 'vitest'

import { preloadClosure } from '../../src/import/script-preloads.ts'
import { fixture } from '../support/fixtures.ts'

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const close of cleanup.splice(0)) close()
})

function checkout(files: Readonly<Record<string, string>>) {
  const f = fixture({ 'project.godot': '[application]\n', ...files })
  cleanup.push(f.close)
  return f
}

it('follows preloads through the scripts it preloads, by res://, relative and uid:// paths', () => {
  const f = checkout({
    'import/legs.gd': 'const Bones = preload("res://lib/bones.gd")\n',
    'lib/bones.gd': 'const Names = preload(\'names.gd\')\nconst Rig = preload("uid://b4rig")\n',
    'lib/names.gd': 'extends RefCounted\n',
    'lib/rig.tres': '[gd_resource type="Resource"]\n',
    'lib/rig.tres.uid': 'uid://b4rig\n',
  })
  expect(preloadClosure(f.ws, 'res://import/legs.gd')).toEqual([
    'res://lib/bones.gd',
    'res://lib/names.gd',
    'res://lib/rig.tres',
  ])
})

it('ends on a preload cycle, leaving out the script itself', () => {
  const f = checkout({
    'a.gd': 'const B = preload("res://b.gd")\n',
    'b.gd': 'const A = preload("res://a.gd")\n',
  })
  expect(preloadClosure(f.ws, 'res://a.gd')).toEqual(['res://b.gd'])
})

it('leaves out preloads outside the project and files the checkout lacks', () => {
  const f = checkout({
    'legs.gd': [
      'const Gone = preload("res://gone.gd")',
      'const Up = preload("../outside.gd")',
      'const Saved = preload("user://saved.tres")',
      'const Unknown = preload("uid://nothing")',
    ].join('\n'),
  })
  expect(preloadClosure(f.ws, 'res://legs.gd')).toEqual([])
})

it('follows a uid:// preload to a resource or an imported source that declares the UID itself, with no UID cache', () => {
  const f = checkout({
    'legs.gd': 'const Rig = preload("uid://b4rig")\nconst Model = preload("uid://c7legs")\n',
    'lib/rig.tres': '[gd_resource type="Resource" format=3 uid="uid://b4rig"]\n',
    'art/legs.glb': 'glTF',
    'art/legs.glb.import': '[remap]\n\nimporter="scene"\ntype="PackedScene"\nuid="uid://c7legs"\n',
  })
  expect(preloadClosure(f.ws, 'res://legs.gd')).toEqual([
    'res://art/legs.glb',
    'res://lib/rig.tres',
  ])
})

it('reads preload calls in code only, never in comments or strings', () => {
  const f = checkout({
    'legs.gd': [
      '# const Old = preload("res://old.gd")',
      'const Hint = "use preload(\\"res://hint.gd\\") here"',
      'const Doc = """',
      'preload("res://doc.gd")',
      '"""',
      'const Bones = preload("res://bones.gd") # preload("res://trailing.gd")',
    ].join('\n'),
    ...Object.fromEntries(
      ['old', 'hint', 'doc', 'bones', 'trailing'].map((name) => [`${name}.gd`, 'extends Node\n']),
    ),
  })
  expect(preloadClosure(f.ws, 'res://legs.gd')).toEqual(['res://bones.gd'])
})

it('follows a preload of a string constant the script declares', () => {
  const f = checkout({
    'legs.gd': [
      'const BONES := "res://bones.gd"',
      'const NAMES: String = "names.gd"',
      'const JOINED = "res://" + "joined.gd"',
      'const Bones = preload(BONES)',
      'const Names = preload(NAMES)',
      'const Joined = preload(JOINED)',
    ].join('\n'),
    'bones.gd': 'extends Node\n',
    'names.gd': 'extends Node\n',
    'joined.gd': 'extends Node\n',
  })
  expect(preloadClosure(f.ws, 'res://legs.gd')).toEqual(['res://bones.gd', 'res://names.gd'])
})
