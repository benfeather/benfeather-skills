// A post-import script changed since the last import makes import reimport the sources that use it,
// however it changed: Godot itself keys a reimport on the source and its .import params only.
import { createHash } from 'node:crypto'
import { join, relative } from 'node:path'

import { afterEach, expect, it } from 'vitest'

import { stateFolder } from '../../src/core/context.ts'
import type { Context } from '../../src/core/operations.ts'
import { importProject } from '../../src/engine/godot.ts'
import {
  changedPostImportScripts,
  commitPostImportScripts,
  postImportScripts,
} from '../../src/import/post-import-scripts.ts'
import { planImport } from '../../src/import/run.ts'
import { isolation } from '../support/fixtures.ts'
import {
  importContext as contextOf,
  postImportCheckout,
  postImportScript as script,
} from '../support/post-import-fixture.ts'

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const close of cleanup.splice(0).toReversed()) close()
})
const onClose = (close: () => void) => {
  cleanup.push(close)
}
const checkout = () => postImportCheckout(onClose)
const importContext = (f: Readonly<ReturnType<typeof checkout>>) => contextOf(f, onClose)

it('a script with no recorded hash counts as changed, with every source that uses it', () => {
  const f = checkout()
  expect(changedPostImportScripts(f.ws)).toMatchObject([
    { script, sources: expect.arrayContaining(['walk.fbx', 'art/idle.fbx']) as unknown },
  ])
})

it('a change to a file the script preloads, directly or through a helper, changes the script', () => {
  const f = checkout()
  f.write(
    'legs_import.gd',
    'extends EditorScenePostImport\nconst Bones = preload("lib/bones.gd")\n',
  )
  f.write('lib/bones.gd', 'const Names = preload("res://lib/names.gd")\n')
  f.write('lib/names.gd', 'const LEFT := "L"\n')
  const all = postImportScripts(f.ws)
  commitPostImportScripts(f.ws, { planned: all, recording: all }, () => true)
  expect(changedPostImportScripts(f.ws)).toEqual([])
  f.write('lib/names.gd', 'const LEFT := "Left"\n')
  expect(changedPostImportScripts(f.ws).map((change) => change.script)).toEqual([script])
})

it('a script whose only preload is commented out keeps the hash of its own bytes', () => {
  const f = checkout()
  const text = 'extends EditorScenePostImport\n# const Bones = preload("lib/bones.gd")\n'
  f.write('legs_import.gd', text)
  f.write('lib/bones.gd', 'extends Node\n')
  const own = createHash('sha256').update(text).digest('hex')
  f.write(
    relative(f.ws.root, join(stateFolder(f.ws.root), 'post-import-scripts.json')),
    JSON.stringify({ [script]: own }),
  )
  expect(changedPostImportScripts(f.ws)).toEqual([])
})

it("a warm cache's import plan reimports the sources of a changed script, and no others", () => {
  const f = checkout()
  const { assets, scripts } = planImport({ ws: f.ws } as Context, f.ws.root)
  expect(assets.toSorted()).toEqual(['art/idle.fbx', 'walk.fbx'])
  expect(scripts.map((change) => change.script)).toEqual([script])
})

it.skipIf(!isolation)(
  'import reports the sources it reimported for a changed script, until the script changes again',
  async () => {
    const f = checkout()
    const ctx = importContext(f)
    const first = await importProject(ctx)
    expect(first).toMatchObject({
      postImportScripts: [
        { script, sources: expect.arrayContaining(['walk.fbx', 'art/idle.fbx']) as unknown },
      ],
    })
    expect(await importProject(ctx)).not.toHaveProperty('postImportScripts')
    f.write('legs_import.gd', 'extends EditorScenePostImport\n# keeps the legs\n')
    expect(changedPostImportScripts(f.ws).map((change) => change.script)).toEqual([script])
    expect(await importProject(ctx)).toHaveProperty('postImportScripts')
    expect(changedPostImportScripts(f.ws)).toEqual([])
  },
  60_000,
)
