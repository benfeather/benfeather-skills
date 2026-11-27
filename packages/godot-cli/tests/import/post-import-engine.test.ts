// On the real engine: a post-import script's output follows a helper it preloads, so editing the
// helper alone has import reimport the scene, which Godot's own staleness check never would; and a
// script that returns null or throws leaves the old scene and the script pending.
import { expect, it } from 'vitest'

import { execute } from '../../src/core/operations.ts'
import { changedPostImportScripts } from '../../src/import/post-import-scripts.ts'
import '../../src/registry.ts'
import { isolation, useFixtures } from '../support/fixtures.ts'
import { importedSceneBytes } from '../support/imported-scene.ts'

const canRun = isolation && Bun.which(process.env['GODOT'] ?? 'godot') !== null
const fixtures = useFixtures()

const importScript = 'res://legs_import.gd'

const postImport = (body: readonly string[]) =>
  [
    '@tool',
    'extends EditorScenePostImport',
    '',
    'const Names = preload("res://lib/names.gd")',
    '',
    '',
    'func _post_import(scene: Node) -> Object:',
    ...body,
    '',
  ].join('\n')

// A glTF of one empty node, imported through the post-import script, which tags its root with the
// helper's constant.
const project = {
  'project.godot': 'config_version=5\n',
  'model.gltf': JSON.stringify({
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ name: 'Legs' }],
  }),
  'model.gltf.import': `[remap]\n\nimporter="scene"\ntype="PackedScene"\n\n[params]\n\nimport_script/path="${importScript}"\n`,
  'legs_import.gd': postImport(['\tscene.set_meta(&"tag", Names.TAG)', '\treturn scene']),
  'lib/names.gd': 'const TAG := "first_tag"\n',
}

/** Which of the tags the imported scene's artifact holds. */
function importedTags(root: string): string[] {
  const scene = importedSceneBytes(root, 'model.gltf')
  return ['first_tag', 'second_tag', 'third_tag'].filter((tag) => scene.includes(tag))
}

it.skipIf(!canRun)(
  'editing a helper the post-import script preloads reimports its scene with the new value',
  async () => {
    const f = fixtures(project)
    expect((await execute('import', {}, f.ws.root)).error).toBeNull()
    expect(importedTags(f.ws.root)).toEqual(['first_tag'])
    f.write('lib/names.gd', 'const TAG := "second_tag"\n')
    const again = await execute('import', {}, f.ws.root)
    expect(again.data).toMatchObject({ postImportScripts: [{ script: importScript }] })
    expect(importedTags(f.ws.root)).toEqual(['second_tag'])
    expect(changedPostImportScripts(f.ws)).toEqual([])
  },
  120_000,
)

it.skipIf(!canRun)(
  'a post-import script that returns null or throws keeps the old scene, and the script pending',
  async () => {
    const f = fixtures(project)
    expect((await execute('import', {}, f.ws.root)).error).toBeNull()
    f.write('lib/names.gd', 'const TAG := "third_tag"\n')
    f.write(
      'legs_import.gd',
      postImport(['\tscene.set_meta(&"tag", Names.TAG)', '\tscene.free()', '\treturn null']),
    )
    const returnsNull = await execute('import', {}, f.ws.root)
    expect(returnsNull.data).toMatchObject({ pendingPostImportScripts: [importScript] })
    expect(importedTags(f.ws.root)).toEqual(['first_tag'])
    expect(changedPostImportScripts(f.ws)).not.toEqual([])
    f.write(
      'legs_import.gd',
      postImport([
        '\tscene.set_meta(&"tag", Names.TAG)',
        '\tvar missing: Variant = null',
        '\treturn missing.call(&"nope")',
      ]),
    )
    expect((await execute('import', {}, f.ws.root)).error).toMatchObject({ code: 'IMPORT_FAILED' })
    expect(importedTags(f.ws.root)).toEqual(['first_tag'])
    expect(changedPostImportScripts(f.ws)).not.toEqual([])
  },
  180_000,
)
