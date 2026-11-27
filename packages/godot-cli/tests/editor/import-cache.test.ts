// The gate and an open editor: the import cache rescanned, or the editor restarted, after git.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'

import { Job } from 'dev-runtime'
import { afterEach, expect, it } from 'vitest'

import { workspace } from '../../src/core/context.ts'
import { refreshEditor } from '../../src/editor/editor.ts'
import { currentImportCache, refreshStaleImports } from '../../src/import/cache-refresh.ts'
import { editorProject } from '../support/editor-project.ts'
import { humanEditor, procfs, recordedCalls } from '../support/fakes.ts'
import {
  ageSources,
  importBase,
  importedAssets,
  importFile,
  md5Entry,
} from '../support/import-fixture.ts'

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const close of cleanup.splice(0).toReversed()) close()
})

const project = (files: Readonly<Record<string, string>> = {}) =>
  editorProject((close) => {
    cleanup.push(close)
  }, files)

/** Puts the registry's data directory variable back as it was, deleted when it was unset. */
function restoreDataHome(value: string | undefined): void {
  if (value === undefined) delete process.env['XDG_DATA_HOME']
  else process.env['XDG_DATA_HOME'] = value
}

it.skipIf(!procfs)(
  'the gate has an open editor rescan a class cache git left stale, as after a merge conflict',
  async () => {
    const { root, f } = project({ 'game/a.gd': 'class_name LootNumbers\nextends Resource\n' })
    await humanEditor(f, root)
    const ws = workspace(root)
    const job = new Job(ws, 'verify', {})
    cleanup.push(() => {
      job.finish('passed', null)
    })
    const ctx = (classes: string) => ({
      ws,
      env: f.env({ FAKE_CLASSES: classes }),
      signal: new AbortController().signal,
      job,
    })
    expect(await refreshStaleImports(ctx('LootNumbers=game/a.gd'), 5000)).toEqual({
      classes: ['LootNumbers'],
    })
    expect(recordedCalls(f).map((c) => c.name)).toContain('editor_refresh')
    // Current now: no second rescan.
    expect(await refreshStaleImports(ctx('LootNumbers=game/a.gd'), 5000)).toBeNull()
    writeFileSync(join(root, 'game/b.gd'), 'class_name LostGear\nextends Node\n')
    const error = await refreshStaleImports(ctx('LootNumbers=game/a.gd'), 1000).catch(
      (e: unknown) => e,
    )
    expect(error).toMatchObject({ code: 'STALE_CLASS_CACHE' })
    expect(String(error)).toContain('LostGear')
    expect(String(error)).toContain('godot-dev editor refresh')
  },
)

it.skipIf(!procfs)(
  'the gate restarts an open editor whose rescan keeps deleted classes, as a real one does',
  async () => {
    const { root, f } = project({ 'game/a.gd': 'class_name LootNumbers\nextends Resource\n' })
    await humanEditor(f, root)
    const ws = workspace(root)
    const job = new Job(ws, 'verify', {})
    cleanup.push(() => {
      job.finish('passed', null)
    })
    // The registry lookup reads this process's XDG_DATA_HOME, as the CLI's own environment.
    const data = process.env['XDG_DATA_HOME']
    process.env['XDG_DATA_HOME'] = f.env()['XDG_DATA_HOME']
    cleanup.push(() => {
      restoreDataHome(data)
    })
    // The rescan keeps Gone, whose script is deleted; the reopened editor builds its cache afresh.
    const ctx = {
      ws,
      env: f.env({
        FAKE_CLASSES: 'LootNumbers=game/a.gd,Gone=game/gone.gd',
        FAKE_START_CLASSES: 'LootNumbers=game/a.gd',
      }),
      signal: new AbortController().signal,
      job,
    }
    expect(await refreshStaleImports(ctx, 3000)).toEqual({
      classes: ['LootNumbers'],
      restarted: true,
    })
    expect(readFileSync(f.godotLog, 'utf8').match(/^editor /gmu)).toHaveLength(2)
    expect(await refreshStaleImports(ctx, 3000)).toBeNull()
  },
  60_000,
)

it.skipIf(!procfs)(
  'a refresh that leaves a deleted class says the cache still lists it, and to restart',
  async () => {
    const { root, f } = project({ 'game/a.gd': 'class_name LootNumbers\nextends Resource\n' })
    await humanEditor(f, root)
    const ws = workspace(root)
    const job = new Job(ws, 'editor refresh', {})
    cleanup.push(() => {
      job.finish('passed', null)
    })
    const ctx = {
      ws,
      env: f.env({ FAKE_CLASSES: 'LootNumbers=game/a.gd,Gone=game/gone.gd' }),
      signal: new AbortController().signal,
      job,
    }
    const error = await refreshEditor(ctx, [], 500).catch((e: unknown) => e)
    expect(error).toMatchObject({ code: 'CLASS_CACHE_INCOMPLETE' })
    expect(String(error)).toContain('still lists deleted Gone')
    expect(String(error)).toContain('godot-dev editor restart')
  },
)

it('without an open editor the gate leaves the class cache to its import step', async () => {
  const { root, f } = project({ 'game/a.gd': 'class_name LootNumbers\nextends Resource\n' })
  const ctx = { ws: workspace(root), env: f.env(), signal: new AbortController().signal }
  expect(await refreshStaleImports(ctx)).toBeNull()
})

it.skipIf(!procfs)(
  'play has an open editor rescan a stale class cache rather than import over it',
  async () => {
    const { root, f } = project({ 'game/a.gd': 'class_name LootNumbers\nextends Resource\n' })
    await humanEditor(f, root)
    const ws = workspace(root)
    const job = new Job(ws, 'play', {})
    cleanup.push(() => {
      job.finish('passed', null)
    })
    const ctx = {
      ws,
      env: f.env({ FAKE_CLASSES: 'LootNumbers=game/a.gd' }),
      signal: new AbortController().signal,
      job,
    }
    expect(await currentImportCache(ctx)).toEqual({ classes: ['LootNumbers'] })
    expect(recordedCalls(f).map((c) => c.name)).toContain('editor_refresh')
    expect(await currentImportCache(ctx)).toBeNull()
  },
)

it.skipIf(!procfs)(
  'the gate has an open editor rescan assets a merge changed, and fails on those it leaves',
  async () => {
    const hornet = { source: 'hornet.glb', ext: 'scn', bytes: 'hornet v1', cached: 'hornet v1' }
    const { root, f } = project(importedAssets([hornet]))
    ageSources(root, [hornet])
    writeFileSync(join(root, 'hornet.glb'), 'hornet v2')
    await humanEditor(f, root)
    const ws = workspace(root)
    const job = new Job(ws, 'verify', {})
    cleanup.push(() => {
      job.finish('passed', null)
    })
    const ctx = (env: Readonly<Record<string, string>>) => ({
      ws,
      env: f.env(env),
      signal: new AbortController().signal,
      job,
    })
    const error = await refreshStaleImports(ctx({}), 1000).catch((e: unknown) => e)
    expect(error).toMatchObject({ code: 'STALE_IMPORTS' })
    expect(String(error)).toContain('hornet.glb')
    // The editor's rescan reimports it.
    const fresh = join(root, '.tmp/fresh')
    mkdirSync(fresh, { recursive: true })
    writeFileSync(join(fresh, `${basename(importBase('hornet.glb'))}.md5`), md5Entry('hornet v2'))
    expect(await refreshStaleImports(ctx({ FAKE_IMPORTS: fresh }), 1000)).toEqual({
      assets: ['hornet.glb'],
    })
    expect(await refreshStaleImports(ctx({}), 1000)).toBeNull()
  },
)

it.skipIf(!procfs)(
  'the gate hands an open editor the sources of a changed post-import script, which its rescan reimports',
  async () => {
    const postImportScript = 'res://legs_import.gd'
    const legs = {
      source: 'legs.fbx',
      ext: 'scn',
      bytes: 'legs',
      cached: 'legs',
      importText: `${importFile('legs.fbx', 'scn')}\n[params]\n\nimport_script/path="${postImportScript}"\n`,
    }
    const { root, f } = project({
      ...importedAssets([legs]),
      'legs_import.gd': 'extends EditorScenePostImport\n',
    })
    ageSources(root, [legs])
    await humanEditor(f, root)
    const ws = workspace(root)
    const job = new Job(ws, 'verify', {})
    cleanup.push(() => {
      job.finish('passed', null)
    })
    const ctx = (env: Readonly<Record<string, string>>) => ({
      ws,
      env: f.env(env),
      signal: new AbortController().signal,
      job,
    })
    // The editor's rescan reimports the source handed to it.
    const fresh = join(root, '.tmp/fresh')
    mkdirSync(fresh, { recursive: true })
    writeFileSync(join(fresh, `${basename(importBase('legs.fbx'))}.md5`), md5Entry('legs'))
    expect(await refreshStaleImports(ctx({ FAKE_IMPORTS: fresh }), 1000)).toEqual({
      assets: ['legs.fbx'],
      postImportScripts: [postImportScript],
    })
    expect(await refreshStaleImports(ctx({}), 1000)).toBeNull()
    // A rescan that doesn't reimport it fails, naming the source.
    writeFileSync(join(root, 'legs_import.gd'), 'extends EditorScenePostImport\n# keeps the legs\n')
    const error = await refreshStaleImports(ctx({}), 1000).catch((e: unknown) => e)
    expect(error).toMatchObject({ code: 'STALE_IMPORTS' })
    expect(String(error)).toContain('legs.fbx')
  },
)
