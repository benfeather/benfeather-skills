// A post-import script changed since the cache's import is stale like a changed asset: doctor and
// the runs before Godot starts name it, and with an editor open, which owns the cache, godot-cli
// edits none of its files and leaves the script pending, naming the fix.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { ownEnv } from '@benfeather-skills/engine-runtime'
import { afterEach, expect, it } from 'vitest'

import { ensureImportCache, importProject } from '../../src/engine/godot.ts'
import { refreshStaleImports } from '../../src/import/cache-refresh.ts'
import { changedPostImportScripts } from '../../src/import/post-import-scripts.ts'
import { importReadiness } from '../../src/import/state.ts'
import { fakeEditor } from '../support/fake-engine.ts'
import { inNamespace, withProcfs } from '../support/fixtures.ts'
import {
  importContext as contextOf,
  postImportCheckout,
  postImportEditor,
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

/**
 * Every import file of the checkout and its cache, by path, with its contents.
 * @param root - The root folder.
 * @returns Every import file of the checkout and its cache, by path, with its contents.
 */
function importFiles(root: string): Record<string, string> {
  const paths = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter(
    (path) => path.endsWith('.import') || path.startsWith(join('.godot', 'imported') + '/'),
  )
  return Object.fromEntries(
    paths.flatMap((path) => {
      try {
        return [[path, readFileSync(join(root, path), 'utf8')]]
      } catch {
        return []
      }
    }),
  )
}

withProcfs(
  'with an editor open, import leaves a changed post-import script pending, naming the headless import, and edits no import file',
  async () => {
    const { root, ws, ctx } = await postImportEditor(onClose)
    const before = importFiles(root)
    const report = await importProject(ctx)
    expect(report).toMatchObject({ skipped: true, pendingPostImportScripts: [script] })
    expect(report).toHaveProperty('next', expect.stringContaining('godot-cli import') as unknown)
    expect(importFiles(root)).toEqual(before)
    expect(changedPostImportScripts(ws).map((change) => change.script)).toEqual([script])
  },
)

withProcfs(
  'with an unreachable open editor, the gate reports known hook drift before calling MCP',
  async () => {
    const { root, ws, f, ctx } = await postImportEditor(onClose)
    const before = importFiles(root)
    const offline = { ...ctx, env: f.env({ FAKE_FAIL: 'editor_refresh' }) }
    const error = await refreshStaleImports(offline, 1000).catch((e: unknown) => e)
    expect(error).toMatchObject({
      code: 'STALE_IMPORTS',
      details: {
        assets: expect.arrayContaining(['walk.fbx', 'art/idle.fbx']) as unknown,
        postImportScripts: [script],
      },
    })
    expect(String(error)).toContain('godot-cli import')
    expect(existsSync(f.mcpLog)).toBe(false)
    expect(importFiles(root)).toEqual(before)
    expect(changedPostImportScripts(ws)).not.toEqual([])
  },
)
