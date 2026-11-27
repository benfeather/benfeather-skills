// A checkout whose assets import through a post-import script, as the post-import tests share it.
import { Job, type Workspace } from 'dev-runtime'

import { workspace } from '../../src/core/context.ts'
import type { Context } from '../../src/core/operations.ts'
import { editorProject } from './editor-project.ts'
import { installShipped } from './extension-project.ts'
import { cache, fakeEngine } from './fake-engine.ts'
import { humanEditor, type Fakes } from './fakes.ts'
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

/** The fixture's assets: walk.fbx and art/idle.fbx through the post-import script, rock.glb not. */
const postImportAssets: readonly Asset[] = [
  scriptedAsset('walk.fbx'),
  scriptedAsset('art/idle.fbx'),
  plain,
]

/** The fixture's files, but project.godot: the script, and each asset with its import. */
const postImportFiles = (): Record<string, string> => ({
  'legs_import.gd': 'extends EditorScenePostImport\n',
  'fresh_cache.cfg': cache([]),
  ...importedAssets(postImportAssets),
})

/**
 * A checkout whose cache holds each asset's import, walk.fbx and art/idle.fbx through the
 * post-import script and rock.glb without one; `onClose` gets what removes it.
 */
export function postImportCheckout(
  onClose: (close: () => void) => void,
): ReturnType<typeof fixture> {
  const f = fixture({ 'project.godot': '[application]\n', ...postImportFiles() })
  onClose(f.close)
  ageSources(f.ws.root, postImportAssets)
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

/**
 * The post-import checkout with a fake editor open on it, the shipped extension installed unless
 * told otherwise, and the context of a gate run there under extra fake settings; `onClose` gets
 * what removes it.
 */
export async function postImportEditor(
  onClose: (close: () => void) => void,
  extension = true,
): Promise<{
  readonly root: string
  readonly ws: Workspace
  readonly f: Fakes
  readonly ctx: (extra?: Readonly<Record<string, string>>) => Context
}> {
  const { root, f } = editorProject(onClose, postImportFiles())
  ageSources(root, postImportAssets)
  if (extension) installShipped(root)
  await humanEditor(f, root)
  const ws = workspace(root)
  const job = new Job(ws, 'verify', {})
  onClose(() => {
    job.finish('passed', null)
  })
  const ctx = (extra: Readonly<Record<string, string>> = {}) => ({
    ws,
    env: f.env(extra),
    signal: new AbortController().signal,
    job,
  })
  return { root, ws, f, ctx }
}
