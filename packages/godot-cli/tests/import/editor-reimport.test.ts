// With an editor open, a changed post-import script's sources are the editor's to reimport: godot-dev
// asks it through its toolkit extension and never edits the editor's import files, whose own scan
// and import would race the edit. A script's hash is recorded only once its sources hold valid
// output from that reimport.
import { readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, expect, it } from 'vitest'

import { refreshStaleImports } from '../../src/import/cache-refresh.ts'
import { changedPostImportScripts } from '../../src/import/post-import-scripts.ts'
import { importReadiness } from '../../src/import/state.ts'
import { procfs, recordedCalls } from '../support/fakes.ts'
import { importBase } from '../support/import-fixture.ts'
import { postImportEditor, postImportScript as script } from '../support/post-import-fixture.ts'

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const close of cleanup.splice(0).toReversed()) close()
})
const editorCheckout = (extension = true) =>
  postImportEditor((close) => {
    cleanup.push(close)
  }, extension)

const scripted = ['walk.fbx', 'art/idle.fbx']

/** The editor's import files for the scripted sources: each .md5 entry's text, each .import's mtime. */
const editorFiles = (root: string) =>
  scripted.map((source) => ({
    md5: readFileSync(join(root, `${importBase(source)}.md5`), 'utf8'),
    settings: statSync(join(root, `${source}.import`)).mtimeMs,
  }))

it.skipIf(!procfs)(
  "the gate has the open editor reimport a changed post-import script's sources, editing none of its import files",
  async () => {
    const { root, ws, f, ctx } = await editorCheckout()
    const before = editorFiles(root)
    expect(await refreshStaleImports(ctx(), 1000)).toMatchObject({ postImportScripts: [script] })
    const reimport = recordedCalls(f).find(({ name }) => name === 'godot_dev_editor_reimport')
    expect(reimport?.args['files']).toEqual(
      expect.arrayContaining(scripted.map((source) => `res://${source}`)),
    )
    expect(editorFiles(root)).toEqual(before)
    expect(changedPostImportScripts(ws)).toEqual([])
    expect(await refreshStaleImports(ctx(), 1000)).toBeNull()
  },
)

it.skipIf(!procfs)(
  "without godot-dev's extension the sources stay stale, naming its install, and no file changes",
  async () => {
    const { root, ws, ctx } = await editorCheckout(false)
    const before = editorFiles(root)
    const error = await refreshStaleImports(ctx(), 1000).catch((e: unknown) => e)
    expect(error).toMatchObject({ code: 'STALE_IMPORTS', details: { postImportScripts: [script] } })
    expect(String(error)).toContain('godot-dev mcp addon --extension-only')
    expect(editorFiles(root)).toEqual(before)
    expect(importReadiness(ws)).toMatchObject({ ready: false, postImportScripts: [script] })
  },
)

it.skipIf(!procfs)(
  'a reimport the editor marks invalid leaves the script pending, in doctor and STALE_IMPORTS',
  async () => {
    const { ws, ctx } = await editorCheckout()
    const error = await refreshStaleImports(ctx({ FAKE_REIMPORT_INVALID: '1' }), 1000).catch(
      (e: unknown) => e,
    )
    expect(error).toMatchObject({ code: 'STALE_IMPORTS', details: { postImportScripts: [script] } })
    expect(String(error)).toContain('valid=false')
    expect(importReadiness(ws)).toMatchObject({ ready: false, postImportScripts: [script] })
  },
)

it.skipIf(!procfs)(
  "an editor that doesn't answer the reimport leaves the script pending",
  async () => {
    const { ws, ctx } = await editorCheckout()
    const error = await refreshStaleImports(
      ctx({ FAKE_FAIL: 'godot_dev_editor_reimport' }),
      1000,
    ).catch((e: unknown) => e)
    expect(error).toMatchObject({ code: 'STALE_IMPORTS', details: { postImportScripts: [script] } })
    expect(changedPostImportScripts(ws).map((change) => change.script)).toEqual([script])
  },
)
