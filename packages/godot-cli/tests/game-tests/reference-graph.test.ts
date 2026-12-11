import { expect, it } from 'vitest'

import { loadable } from '../../src/change/place.ts'
import { reached, referenceGraph } from '../../src/game-tests/reference-graph.ts'
import { useFixtures, defined } from '../support/fixtures.ts'

const fixture = useFixtures()

const sorted = (paths: Iterable<string>) => [...paths].toSorted((a, b) => (a < b ? -1 : 1))

it('a file loads what it names by res:// path, uid:// and class_name, and through them more', () => {
  const f = fixture({
    'game/run.gd': 'class_name Run\nextends Node\nconst Torch := preload("res://items/torch.gd")\n',
    'items/torch.gd': 'class_name Torch\nextends Node\nvar kind := load("uid://abc")\n',
    'items/torch_kind.tres': '[gd_resource type="Resource" uid="uid://abc" format=3]\n',
    'items/beam.gdshader': 'shader_type spatial;\n',
    'items/beam.gdshader.uid': 'uid://beam\n',
    'items/torch.png': 'png',
    'items/torch.png.import': 'uid="uid://pic"\nsource_file="res://items/torch.png"\n',
    'items/lamp.gd':
      'extends Node\nvar s := load("uid://beam")\nvar p := load("uid://pic")\nvar n := load("uid://gone")\n',
    'tests/run_test.gd': 'extends SceneTree\nfunc _init() -> void:\n\tvar r: Run = null\n',
  })
  const graph = referenceGraph(f.ws)
  expect(sorted(reached(graph, ['tests/run_test.gd']))).toEqual([
    'game/run.gd',
    'items/torch.gd',
    'items/torch_kind.tres',
    'tests/run_test.gd',
  ])
  expect(graph.get('items/lamp.gd')).toEqual(['items/beam.gdshader', 'items/torch.png'])
  // A sidecar is its source's, never a file of the graph's own.
  expect(graph.has('items/torch.png.import')).toBe(false)
  expect(graph.has('items/beam.gdshader.uid')).toBe(false)
})

it('a path a script builds stands for every file under the part it spells out', () => {
  const f = fixture({
    'wear/masks/a.png': 'png',
    'wear/masks/b.png': 'png',
    'wear/other.png': 'png',
    'wear/catalogue.gd': 'const MASK := "res://wear/masks/%s.png"\n',
    'levels/hotel/hotel.tscn': '[gd_scene format=3]\n',
    'levels/pick.gd': 'func scene(n: String) -> String:\n\treturn "res://levels/" + n\n',
    'menus/again.gd': 'func scene(n: String) -> String:\n\treturn "res://levels/" + n\n',
  })
  const graph = referenceGraph(f.ws)
  expect(graph.get('wear/catalogue.gd')).toEqual(['wear/masks/a.png', 'wear/masks/b.png'])
  expect(graph.get('levels/pick.gd')).toEqual(['levels/hotel/hotel.tscn'])
  expect(graph.get('menus/again.gd')).toEqual(['levels/hotel/hotel.tscn', 'levels/pick.gd'])
})

it('a class named in a string or a comment, or by a file of no script, is no load', () => {
  const f = fixture({
    'game/run.gd': 'class_name Run\nextends Node\n',
    'game/talk.gd':
      'extends Node\n## Starts a [Run].\nfunc f() -> void:\n\tprint("Run away")  # Run\n\tprint(\'Run\')\n',
    'game/run.tscn': '[gd_scene format=3]\n[node name="Run" type="Node"]\n',
  })
  const graph = referenceGraph(f.ws)
  expect(graph.get('game/talk.gd')).toEqual([])
  expect(graph.get('game/run.tscn')).toEqual([])
})

it("a bare res:// in the game names every file, in an add-on none, and an add-on loads none of the game's", () => {
  const f = fixture({
    'kinds/find.gd': 'static func find(folder := "res://") -> void:\n\tpass\n',
    'addons/kit/paths.gd':
      'class_name KitPaths\nfunc ok(p: String) -> bool:\n\treturn p.begins_with("res://")\n',
    'addons/kit/server.gd':
      'extends Node\nconst Paths := preload("res://addons/kit/paths.gd")\nvar m: Main\n',
    'game/main.gd': 'class_name Main\nextends Node\n',
  })
  const graph = referenceGraph(f.ws)
  expect(graph.get('kinds/find.gd')).toContain('game/main.gd')
  expect(graph.get('addons/kit/paths.gd')).toEqual([])
  expect(graph.get('addons/kit/server.gd')).toEqual(['addons/kit/paths.gd'])
})

it('project.godot loads its autoloads and settings, not its main scene or editor plug-ins', () => {
  const f = fixture({
    'project.godot': [
      '[application]',
      'run/main_scene="res://game/main.tscn"',
      '[autoload]',
      'Lobby="*uid://lobby"',
      '[editor_plugins]',
      'enabled=PackedStringArray("res://addons/kit/plugin.cfg")',
      '[audio]',
      'buses/default_bus_layout="res://audio/buses.tres"',
      '',
    ].join('\n'),
    'game/main.tscn': '[gd_scene format=3]\n',
    'game/lobby.gd': 'extends Node\n',
    'game/lobby.gd.uid': 'uid://lobby\n',
    'addons/kit/plugin.cfg': '[plugin]\n',
    'audio/buses.tres': '[gd_resource format=3]\n',
  })
  expect(sorted(defined(referenceGraph(f.ws).get('project.godot')))).toEqual([
    'audio/buses.tres',
    'game/lobby.gd',
  ])
})

it("a scan from res:// passes docs and tools' files, which no run can load", () => {
  const f = fixture({
    'kinds/find.gd': 'static func find(folder := "res://") -> void:\n\tpass\n',
    'kinds/torch.png': 'png',
    'kinds/torch.png.import': '[remap]\n',
    'README.md': '# A doc\n',
    'vitest.config.ts': 'export default {}\n',
  })
  const memo = new Map<string, boolean>()
  const reach = [...reached(referenceGraph(f.ws), ['kinds/find.gd'])]
  expect(reach).toEqual(
    expect.arrayContaining(['README.md', 'vitest.config.ts', 'kinds/torch.png']),
  )
  expect(sorted(reach.filter((path) => loadable(f.ws, path, memo)))).toEqual([
    'kinds/find.gd',
    'kinds/torch.png',
  ])
})
