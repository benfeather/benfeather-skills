// On the real engine: a post-import script's output follows a helper it preloads, so editing the
// helper alone has import reimport the scene, which Godot's own staleness check never would; and a
// script that returns null or throws leaves the old scene and the script pending; and the game's
// autoloads neither join a hook's dependencies nor fail its import.
import { expect, it } from 'vitest'

import { execute } from '../../src/core/operations.ts'
import { changedPostImportScripts } from '../../src/import/post-import-scripts.ts'
import { importReadiness } from '../../src/import/state.ts'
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
  'lib/uid.gd.uid': 'uid://c4hf0yrlgrdtk\n',
}

/** Which of the tags the imported scene's artifact holds. */
function importedTags(root: string): string[] {
  const scene = importedSceneBytes(root, 'model.gltf')
  return ['first_tag', 'second_tag', 'third_tag'].filter((tag) => scene.includes(tag))
}

const helperForms = [
  { path: 'lib/names.gd', expression: '"res://lib/names.gd"' },
  { path: 'lib/inherited.gd', expression: '"res://lib/relay.gd"' },
  { path: 'lib/escaped.gd', expression: String.raw`"res://lib/\u0065scaped.gd"` },
  { path: 'lib/formatted.gd', expression: '"res://lib/%s.gd" % "formatted"' },
  { path: 'lib/qualified.gd', expression: 'Paths.HELPER_PATH' },
  { path: 'lib/uid.gd', expression: '"uid://c4hf0yrlgrdtk"' },
]

it.skipIf(!canRun).each(helperForms)(
  'editing only $path makes its scene stale and reimports it with the new value',
  async ({ path, expression }) => {
    const hook = project['legs_import.gd'].replace(
      'const Names = preload("res://lib/names.gd")',
      [
        'const Paths = preload("res://lib/paths.gd")',
        'const HELPER_PATH: String = "res://lib/names.gd"',
        `const Names = preload(${expression})`,
      ].join('\n'),
    )
    const f = fixtures({
      ...project,
      'legs_import.gd': hook,
      'lib/relay.gd': 'extends "res://lib/inherited.gd"\n',
      'lib/paths.gd': 'const HELPER_PATH: String = "res://lib/qualified.gd"\n',
      [path]: 'const TAG := "first_tag"\n',
    })
    expect((await execute('import', {}, f.ws.root)).error).toBeNull()
    expect(importedTags(f.ws.root)).toEqual(['first_tag'])
    expect(importReadiness(f.ws)).toMatchObject({ ready: true })

    f.write(path, 'const TAG := "second_tag"\n')
    expect(importReadiness(f.ws)).toMatchObject({
      ready: false,
      postImportScripts: [importScript],
    })
    const again = await execute('import', {}, f.ws.root)
    expect(again.data).toMatchObject({ postImportScripts: [{ script: importScript }] })
    expect(importedTags(f.ws.root)).toEqual(['second_tag'])
    expect(importReadiness(f.ws)).toMatchObject({ ready: true })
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

const ineligibleHooks = [
  { find: '@tool\n', replace: '', problem: 'tool script' },
  {
    find: 'extends EditorScenePostImport',
    replace: 'extends Node',
    problem: 'extend EditorScenePostImport',
  },
]

it.skipIf(!canRun).each(ineligibleHooks)(
  'an ineligible post-import hook fails the import ($problem) and leaves the hook pending',
  async ({ find, replace, problem }) => {
    const f = fixtures(project)
    expect((await execute('import', {}, f.ws.root)).error).toBeNull()
    f.write('legs_import.gd', project['legs_import.gd'].replace(find, replace))
    const failed = await execute('import', {}, f.ws.root)
    expect(failed.error).toMatchObject({ code: 'IMPORT_FAILED' })
    expect(failed.error?.message).toContain(importScript)
    expect(failed.error?.message).toContain(problem)
    expect(importedTags(f.ws.root)).toEqual(['first_tag'])
    expect(importReadiness(f.ws)).toMatchObject({ ready: false, postImportScripts: [importScript] })
  },
  120_000,
)

// The game's autoload, which the resolver must not run: it preloads a script no hook names.
const withAutoload = (manager: string) => ({
  ...project,
  'project.godot': 'config_version=5\n\n[autoload]\n\nGameManager="*res://game/manager.gd"\n',
  'game/manager.gd': manager,
  'game/levels.gd': 'const FIRST := "start"\n',
})

it.skipIf(!canRun)(
  "an autoload's preloads join no hook's dependencies",
  async () => {
    const f = fixtures(
      withAutoload('extends Node\n\nconst Levels = preload("res://game/levels.gd")\n'),
    )
    expect((await execute('import', {}, f.ws.root)).error).toBeNull()
    f.write('game/levels.gd', 'const FIRST := "moved"\n')
    expect(importReadiness(f.ws)).toMatchObject({ ready: true })
  },
  120_000,
)

it.skipIf(!canRun)(
  'an autoload that logs an error leaves the import passing',
  async () => {
    const f = fixtures(
      withAutoload('extends Node\n\n\nfunc _ready() -> void:\n\tpush_error("no steam")\n'),
    )
    expect((await execute('import', {}, f.ws.root)).error).toBeNull()
    expect(importedTags(f.ws.root)).toEqual(['first_tag'])
    expect(importReadiness(f.ws)).toMatchObject({ ready: true })
  },
  120_000,
)

it.skipIf(!canRun)(
  'a post-import hook that names an autoload fails the import, naming the autoload',
  async () => {
    const f = fixtures({
      ...withAutoload('extends Node\n\nconst TAG := "managed"\n'),
      'legs_import.gd': postImport(['\tscene.set_meta(&"tag", GameManager.TAG)', '\treturn scene']),
    })
    const failed = await execute('import', {}, f.ws.root)
    expect(failed.error).toMatchObject({ code: 'IMPORT_FAILED' })
    expect(failed.error?.message).toContain('autoload GameManager')
    expect(importReadiness(f.ws)).toMatchObject({ ready: false, postImportScripts: [importScript] })
  },
  120_000,
)
