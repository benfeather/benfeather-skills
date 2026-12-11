// A checkout whose assets import through a post-import script, as the post-import tests share it.
import { type Workspace, ownEnv } from '@benfeather-skills/engine-runtime'

import { workspace } from '../../src/core/context.ts'
import { Job } from '../../src/core/jobs.ts'
import type { Context } from '../../src/core/operations.ts'
import { editorProject } from './editor-project.ts'
import { cache, fakeEngine } from './fake-engine.ts'
import { humanEditor, type Fakes } from './fakes.ts'
import { fixture } from './fixtures.ts'
import { ageSources, importedAssets, importFile, type Asset } from './import-fixture.ts'

/** The post-import script the fixture's scripted sources name. */
export const postImportScript = 'res://legs_import.gd'

/**
 * A scene source whose .import names the post-import script, imported as it stands.
 * @param source - The source.
 * @returns A scene source whose .import names the post-import script, imported as it stands.
 */
const scriptedAsset = (source: string): Asset => ({
  source,
  ext: 'scn',
  bytes: source,
  cached: source,
  importText: `${importFile(source, 'scn')}\n[params]\n\nimport_script/path="${postImportScript}"\n`,
})

const plain: Asset = { source: 'rock.glb', ext: 'scn', bytes: 'rock', cached: 'rock' }

/** The fixture's assets: walk.fbx and art/idle.fbx through the post-import script, rock.glb not. */
const postImportAssets: readonly Asset[] = [
  scriptedAsset('walk.fbx'),
  scriptedAsset('art/idle.fbx'),
  plain,
]

/**
 * The fixture's files, but project.godot: the script, and each asset with its import.
 * @returns The fixture's files, but project.godot.
 */
const postImportFiles = (): Record<string, string> => ({
  'legs_import.gd': 'extends EditorScenePostImport\n',
  'fresh_cache.cfg': cache([]),
  ...importedAssets(postImportAssets),
})

/**
 * A checkout whose cache holds each asset's import, walk.fbx and art/idle.fbx through the
 * post-import script and rock.glb without one; `onClose` gets what removes it.
 * @param onClose - The on close.
 * @returns A checkout whose cache holds each asset's import.
 */
export function postImportCheckout(
  onClose: (close: () => void) => void,
): ReturnType<typeof fixture> {
  const f = fixture({ 'project.godot': '[application]\n', ...postImportFiles() })
  onClose(f.close)
  ageSources(f.ws.root, postImportAssets)
  return f
}

/**
 * The context of an import on the checkout, with the fake engine and a job `onClose` finishes.
 * @param f - The fixture.
 * @param onClose - The on close.
 * @returns The context of an import on the checkout, with the fake engine and a job `onClose`
 *   finishes.
 */
export function importContext(
  f: Readonly<ReturnType<typeof postImportCheckout>>,
  onClose: (close: () => void) => void,
): Context {
  const job = new Job(f.ws, 'fixture', {})
  onClose(() => {
    job.finish('passed', null)
  })
  const env = {
    ...ownEnv(),
    GODOT: fakeEngine(f.ws.root),
    ENGINE_RUNTIME_JOB_DIR: job.directory,
  }
  return { ws: f.ws, env, signal: new AbortController().signal, job }
}

/**
 * The post-import checkout with a fake editor open on it, and the context of a gate run there;
 * `onClose` gets what removes it.
 * @param onClose - The on close.
 * @returns The post-import checkout with a fake editor open on it, and the context of a gate run
 *   there.
 */
export async function postImportEditor(onClose: (close: () => void) => void): Promise<{
  readonly root: string
  readonly ws: Workspace
  readonly f: Fakes
  readonly ctx: Context
}> {
  const { root, f } = editorProject(onClose, postImportFiles())
  ageSources(root, postImportAssets)
  await humanEditor(f, root)
  const ws = workspace(root)
  const job = new Job(ws, 'verify', {})
  onClose(() => {
    job.finish('passed', null)
  })
  const ctx = { ws, env: f.env(), signal: new AbortController().signal, job }
  return { root, ws, f, ctx }
}
