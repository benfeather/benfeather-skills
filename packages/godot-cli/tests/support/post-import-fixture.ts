// A checkout whose assets import through a post-import script, as the post-import tests share it.
import { Job } from 'dev-runtime'

import type { Context } from '../../src/core/operations.ts'
import { cache, fakeEngine } from './fake-engine.ts'
import { fixture } from './fixtures.ts'
import { ageSources, importedAssets, importFile, type Asset } from './import-fixture.ts'

/** The post-import script the fixture's scripted sources name. */
export const postImportScript = 'res://legs_import.gd'

/** A scene source whose .import names the post-import script, imported as it stands. */
const scriptedAsset = (source: string): Asset => ({
  source,
  ext: 'scn',
  bytes: source,
  cached: source,
  importText: `${importFile(source, 'scn')}\n[params]\n\nimport_script/path="${postImportScript}"\n`,
})

const plain: Asset = { source: 'rock.glb', ext: 'scn', bytes: 'rock', cached: 'rock' }

/**
 * A checkout whose cache holds each asset's import, walk.fbx and art/idle.fbx through the
 * post-import script and rock.glb without one; `onClose` gets what removes it.
 */
export function postImportCheckout(
  onClose: (close: () => void) => void,
): ReturnType<typeof fixture> {
  const assets = [scriptedAsset('walk.fbx'), scriptedAsset('art/idle.fbx'), plain]
  const f = fixture({
    'project.godot': '[application]\n',
    'legs_import.gd': 'extends EditorScenePostImport\n',
    'fresh_cache.cfg': cache([]),
    ...importedAssets(assets),
  })
  onClose(f.close)
  ageSources(f.ws.root, assets)
  return f
}

/** The context of an import on the checkout, with the fake engine and a job `onClose` finishes. */
export function importContext(
  f: Readonly<ReturnType<typeof postImportCheckout>>,
  onClose: (close: () => void) => void,
): Context {
  const job = new Job(f.ws, 'fixture', {})
  onClose(() => {
    job.finish('passed', null)
  })
  const env = { ...process.env, GODOT: fakeEngine(f.ws.root), GODOT_DEV_JOB_DIR: job.directory }
  return { ws: f.ws, env, signal: new AbortController().signal, job }
}
