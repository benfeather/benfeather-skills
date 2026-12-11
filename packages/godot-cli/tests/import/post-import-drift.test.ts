// A post-import script changed since the cache's import is stale like a changed asset: doctor and
// the runs before Godot starts name it, and with an editor open, which owns the cache, godot-cli
// edits none of its files and leaves the script pending, naming the fix.
import { ownEnv } from '@benfeather-skills/engine-runtime'
import { afterEach, expect, it } from 'vitest'

import { ensureImportCache } from '../../src/engine/godot.ts'
import { importReadiness } from '../../src/import/state.ts'
import { fakeEditor } from '../support/fake-engine.ts'
import { inNamespace, withProcfs } from '../support/fixtures.ts'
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

withProcfs(
  'with an editor open, STALE_IMPORTS names a changed post-import script and the headless import that clears it',
  async () => {
    const f = checkout()
    cleanup.push(await fakeEditor(f.ws.root))
    const ctx = { ws: f.ws, env: ownEnv(), signal: new AbortController().signal }
    const error = await ensureImportCache(ctx).catch((e: unknown) => e)
    expect(error).toMatchObject({ code: 'STALE_IMPORTS' })
    expect(String(error)).toContain(script)
    expect(String(error)).toContain('godot-cli import')
    // Nothing records the script while the editor is open, so the retry still finds them stale.
    expect(await ensureImportCache(ctx).catch((e: unknown) => e)).toMatchObject({
      code: 'STALE_IMPORTS',
      details: { assets: expect.arrayContaining(['walk.fbx', 'art/idle.fbx']) as unknown },
    })
  },
)

inNamespace(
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
