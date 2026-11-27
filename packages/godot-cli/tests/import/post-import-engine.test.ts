// On the real engine: a post-import script's output follows a helper it preloads, so editing the
// helper alone has import reimport the scene, which Godot's own staleness check never would.
import { expect, it } from 'vitest'

import { execute } from '../../src/core/operations.ts'
import '../../src/registry.ts'
import { isolation, useFixtures } from '../support/fixtures.ts'

const canRun = isolation && Bun.which(process.env['GODOT'] ?? 'godot') !== null
const fixtures = useFixtures()

const importScript = 'res://legs_import.gd'

// A glTF of one empty node, imported through the post-import script, which tags its root with the
// helper's constant; print_tag.gd loads the imported scene and prints that tag.
const project = {
  'project.godot': 'config_version=5\n',
  'model.gltf': JSON.stringify({
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ name: 'Legs' }],
  }),
  'model.gltf.import': `[remap]\n\nimporter="scene"\ntype="PackedScene"\n\n[params]\n\nimport_script/path="${importScript}"\n`,
  'legs_import.gd': [
    '@tool',
    'extends EditorScenePostImport',
    '',
    'const Names = preload("res://lib/names.gd")',
    '',
    '',
    'func _post_import(scene: Node) -> Object:',
    '\tscene.set_meta(&"tag", Names.TAG)',
    '\treturn scene',
    '',
  ].join('\n'),
  'lib/names.gd': 'const TAG := "first"\n',
  'print_tag.gd': [
    'extends SceneTree',
    '',
    '',
    'func _initialize() -> void:',
    '\tvar scene := (load("res://model.gltf") as PackedScene).instantiate()',
    '\tprint("TAG ", scene.get_meta(&"tag", "none"))',
    '\tscene.free()',
    '\tquit()',
    '',
  ].join('\n'),
}

/** The tag the imported scene's root carries, as Godot loads it. */
async function importedTag(root: string): Promise<string | undefined> {
  const forward = ['--path', '.', '-s', 'res://print_tag.gd']
  const result = await execute('engine run', { forward, grep: '^TAG ' }, root)
  expect(result.error).toBeNull()
  const { lines } = result.data as { lines: string[] }
  return lines[0]?.slice('TAG '.length)
}

it.skipIf(!canRun)(
  'editing a helper the post-import script preloads reimports its scene with the new value',
  async () => {
    const f = fixtures(project)
    expect((await execute('import', {}, f.ws.root)).error).toBeNull()
    expect(await importedTag(f.ws.root)).toBe('first')
    f.write('lib/names.gd', 'const TAG := "second"\n')
    const again = await execute('import', {}, f.ws.root)
    expect(again.data).toMatchObject({ postImportScripts: [{ script: importScript }] })
    expect(await importedTag(f.ws.root)).toBe('second')
  },
  120_000,
)
