// On the real engine: editing a post-import script has import reimport its scene, which Godot's own
// staleness check never would, and an unchanged script reimports nothing; a script that returns
// null or throws leaves the old scene and the script pending.
import { expect } from 'vitest'

import { execute } from '../../src/core/operations.ts'
import { changedPostImportScripts } from '../../src/import/post-import-scripts.ts'
import { importReadiness } from '../../src/import/state.ts'
import { loadOperations } from '../../src/registry.ts'
import { useFixtures, withGodot, testLimitMs } from '../support/fixtures.ts'
import { importedSceneBytes } from '../support/imported-scene.ts'

await loadOperations()

const fixtures = useFixtures()

const importScript = 'res://legs_import.gd'

const postImport = (body: readonly string[]) =>
  [
    '@tool',
    'extends EditorScenePostImport',
    '',
    '',
    'func _post_import(scene: Node) -> Object:',
    ...body,
    '',
  ].join('\n')

const tagging = (tag: string) =>
  postImport([`\tscene.set_meta(&"tag", "${tag}")`, '\treturn scene'])

// A glTF of one empty node, imported through the post-import script, which tags its root.
const project = {
  'project.godot': 'config_version=5\n',
  'model.gltf': JSON.stringify({
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ name: 'Legs' }],
  }),
  'model.gltf.import': `[remap]\n\nimporter="scene"\ntype="PackedScene"\n\n[params]\n\nimport_script/path="${importScript}"\n`,
  'legs_import.gd': tagging('first_tag'),
}

/**
 * Which of the tags the imported scene's artifact holds.
 * @param root - The root folder.
 * @returns Which of the tags the imported scene's artifact holds.
 */
function importedTags(root: string): string[] {
  const scene = importedSceneBytes(root, 'model.gltf')
  return ['first_tag', 'second_tag'].filter((tag) => scene.includes(tag))
}

withGodot(
  'editing the post-import script reimports its scene with the new value, and an unchanged one nothing',
  async () => {
    const f = fixtures(project)
    expect((await execute('import', {}, f.ws.root)).error).toBeNull()
    expect(importedTags(f.ws.root)).toEqual(['first_tag'])
    expect(importReadiness(f.ws)).toMatchObject({ ready: true })
    expect((await execute('import', {}, f.ws.root)).data).not.toHaveProperty('postImportScripts')

    f.write('legs_import.gd', tagging('second_tag'))
    expect(importReadiness(f.ws)).toMatchObject({
      ready: false,
      postImportScripts: [importScript],
    })
    const again = await execute('import', {}, f.ws.root)
    expect(again.data).toMatchObject({ postImportScripts: [{ script: importScript }] })
    expect(importedTags(f.ws.root)).toEqual(['second_tag'])
    expect(importReadiness(f.ws)).toMatchObject({ ready: true })
  },
  testLimitMs,
)

withGodot(
  'a post-import script that returns null or throws keeps the old scene, and the script pending',
  async () => {
    const f = fixtures(project)
    expect((await execute('import', {}, f.ws.root)).error).toBeNull()
    f.write('legs_import.gd', postImport(['\tscene.free()', '\treturn null']))
    const returnsNull = await execute('import', {}, f.ws.root)
    expect(returnsNull.data).toMatchObject({ pendingPostImportScripts: [importScript] })
    expect(importedTags(f.ws.root)).toEqual(['first_tag'])
    expect(changedPostImportScripts(f.ws)).not.toEqual([])
    f.write(
      'legs_import.gd',
      postImport(['\tvar missing: Variant = null', '\treturn missing.call(&"nope")']),
    )
    expect((await execute('import', {}, f.ws.root)).error).toMatchObject({ code: 'IMPORT_FAILED' })
    expect(importedTags(f.ws.root)).toEqual(['first_tag'])
    expect(changedPostImportScripts(f.ws)).not.toEqual([])
  },
  testLimitMs,
)
