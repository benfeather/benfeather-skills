// A post-import script changed since the cache's import is stale like a changed asset: doctor and
// the runs before Godot starts name it, and with an editor open godot-dev hands its sources to the
// editor's next rescan, which reimports a source only when the source or its .import changes.
import { statSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, expect, it } from 'vitest'

import { ensureImportCache } from '../../src/engine/godot.ts'
import { changedPostImportScripts } from '../../src/import/post-import-scripts.ts'
import { handScriptChangesToEditor, importReadiness, staleImports } from '../../src/import/state.ts'
import { fakeEditor } from '../support/fake-engine.ts'
import { isolation, procfs } from '../support/fixtures.ts'
import { importBase, md5Entry } from '../support/import-fixture.ts'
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

it("doctor's imports name a changed post-import script, with its sources among the stale assets", () => {
  const f = checkout()
  const readiness = importReadiness(f.ws)
  expect(readiness).toMatchObject({ ready: false, postImportScripts: [script] })
  expect(readiness).toHaveProperty(
    'staleAssets',
    expect.arrayContaining(['walk.fbx', 'art/idle.fbx']) as unknown,
  )
  expect(readiness).not.toHaveProperty(
    'staleAssets',
    expect.arrayContaining(['rock.glb']) as unknown,
  )
})

it("handing a script change to the editor leaves its sources stale, for the editor's rescan, until reimported", () => {
  const f = checkout()
  const settingsBefore = statSync(join(f.ws.root, 'walk.fbx.import')).mtimeMs
  expect(staleImports(f.ws)).toEqual([])
  handScriptChangesToEditor(f.ws)
  // The record now holds the script; the missing .md5 entries hold the change.
  expect(changedPostImportScripts(f.ws)).toEqual([])
  expect(importReadiness(f.ws)).not.toHaveProperty('postImportScripts')
  expect(staleImports(f.ws).toSorted()).toEqual(['art/idle.fbx', 'walk.fbx'])
  // Godot's scan tests a source for reimport only when its .import file's mtime moved.
  expect(statSync(join(f.ws.root, 'walk.fbx.import')).mtimeMs).toBeGreaterThan(settingsBefore)
  for (const source of ['walk.fbx', 'art/idle.fbx'])
    f.write(`${importBase(source)}.md5`, md5Entry(source))
  expect(staleImports(f.ws)).toEqual([])
})

it.skipIf(!procfs)(
  'with an editor open, STALE_IMPORTS names a changed post-import script and hands it to the editor',
  async () => {
    const f = checkout()
    cleanup.push(await fakeEditor(f.ws.root))
    const ctx = { ws: f.ws, env: process.env, signal: new AbortController().signal }
    const error = await ensureImportCache(ctx).catch((e: unknown) => e)
    expect(error).toMatchObject({ code: 'STALE_IMPORTS' })
    expect(String(error)).toContain(script)
    expect(String(error)).toContain('godot-dev editor refresh')
    // Until the editor's rescan reimports them, the retry still finds the sources stale.
    expect(await ensureImportCache(ctx).catch((e: unknown) => e)).toMatchObject({
      code: 'STALE_IMPORTS',
      details: { assets: expect.arrayContaining(['walk.fbx', 'art/idle.fbx']) as unknown },
    })
  },
)

it.skipIf(!isolation)(
  'a run imports the sources of a changed post-import script first, though no asset is stale',
  async () => {
    const f = checkout()
    const ctx = importContext(f)
    expect(await ensureImportCache(ctx)).toMatchObject({
      imported: true,
      postImportScripts: [script],
    })
    expect(await ensureImportCache(ctx)).toBeNull()
  },
  60_000,
)
