import { Job } from 'dev-runtime'
// A post-import script changed since the last import makes import reimport the sources that use it,
// however it changed: Godot itself keys a reimport on the source and its .import params only.
import { afterEach, expect, it } from 'vitest'

import type { Context } from '../../src/core/operations.ts'
import { importProject } from '../../src/engine/godot.ts'
import {
  changedPostImportScripts,
  recordPostImportScripts,
} from '../../src/import/post-import-scripts.ts'
import { planImport } from '../../src/import/run.ts'
import { cache, fakeEngine } from '../support/fake-engine.ts'
import { fixture, isolation } from '../support/fixtures.ts'
import { ageSources, importedAssets, importFile, type Asset } from '../support/import-fixture.ts'

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const close of cleanup.splice(0).toReversed()) close()
})

const script = 'res://legs_import.gd'
/** A scene source whose .import names the post-import script, imported as it stands. */
const scripted = (source: string): Asset => ({
  source,
  ext: 'scn',
  bytes: source,
  cached: source,
  importText: `${importFile(source, 'scn')}\n[params]\n\nimport_script/path="${script}"\n`,
})
const plain: Asset = { source: 'rock.glb', ext: 'scn', bytes: 'rock', cached: 'rock' }

/** A checkout whose cache holds each asset's import, two of them through the post-import script. */
function checkout() {
  const assets = [scripted('walk.fbx'), scripted('art/idle.fbx'), plain]
  const f = fixture({
    'project.godot': '[application]\n',
    'legs_import.gd': 'extends EditorScenePostImport\n',
    'fresh_cache.cfg': cache([]),
    ...importedAssets(assets),
  })
  cleanup.push(f.close)
  ageSources(f.ws.root, assets)
  return f
}

/** The context of an import on the checkout, with the fake engine and a job of its own. */
function importContext(f: Readonly<ReturnType<typeof checkout>>): Context {
  const job = new Job(f.ws, 'fixture', {})
  cleanup.push(() => {
    job.finish('passed', null)
  })
  const env = { ...process.env, GODOT: fakeEngine(f.ws.root), GODOT_DEV_JOB_DIR: job.directory }
  return { ws: f.ws, env, signal: new AbortController().signal, job }
}

it('a script with no recorded hash counts as changed, with every source that uses it', () => {
  const f = checkout()
  expect(changedPostImportScripts(f.ws)).toEqual([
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
  recordPostImportScripts(f.ws)
  expect(changedPostImportScripts(f.ws)).toEqual([])
  f.write('lib/names.gd', 'const LEFT := "Left"\n')
  expect(changedPostImportScripts(f.ws).map((change) => change.script)).toEqual([script])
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
    expect(first).toHaveProperty('postImportScripts', [
      { script, sources: expect.arrayContaining(['walk.fbx', 'art/idle.fbx']) as unknown },
    ])
    expect(await importProject(ctx)).not.toHaveProperty('postImportScripts')
    f.write('legs_import.gd', 'extends EditorScenePostImport\n# keeps the legs\n')
    expect(changedPostImportScripts(f.ws).map((change) => change.script)).toEqual([script])
    expect(await importProject(ctx)).toHaveProperty('postImportScripts')
    expect(changedPostImportScripts(f.ws)).toEqual([])
  },
  60_000,
)
