// A merge or a rebuild that changes an asset leaves Godot's import cache behind it (#598): the run
// then fails with a bare "Cannot open file res://.godot/imported/...". The runners find such assets
// by a scan of the cache, and import them before Godot plays the checkout.
import { existsSync, rmSync, statSync, utimesSync } from 'node:fs'
import { basename, join } from 'node:path'

import { type Workspace, ownEnv } from '@benfeather-skills/engine-runtime'
import { afterEach, expect, it } from 'vitest'

import { Job } from '../../src/core/jobs.ts'
import { engineProject, ensureImportCache } from '../../src/engine/godot.ts'
import {
  cacheOriginPath,
  importReadiness,
  recordCacheOrigin,
  staleImports,
} from '../../src/import/state.ts'
import { loadOperations } from '../../src/registry.ts'
import { cache, fakeEditor, fakeEngine } from '../support/fake-engine.ts'
import { fixture, inNamespace, withProcfs } from '../support/fixtures.ts'
import {
  ageSources,
  importBase,
  importedAssets,
  importFile,
  md5Entry,
  type Asset,
} from '../support/import-fixture.ts'

await loadOperations()

const cleanup: (() => void)[] = []
afterEach(() => {
  for (const close of cleanup.splice(0).toReversed()) close()
})

const hornet = { source: 'hornet.glb', ext: 'scn', bytes: 'hornet v1', cached: 'hornet v1' }
// A VRAM-compressed texture's imported file carries two extensions.
const colormap = { source: 'art/colormap.png', ext: 's3tc.ctex', bytes: 'red', cached: 'red' }

/**
 * A checkout holding the assets, each with its import cached, and sources older than it.
 * @returns A checkout holding the assets, each with its import cached, and sources older than it.
 */
function checkoutImporting(...assets: readonly Asset[]) {
  const f = fixture({ 'project.godot': '[application]\n', ...importedAssets(assets) })
  cleanup.push(f.close)
  ageSources(f.ws.root, assets)
  return f
}

/**
 * A checkout whose asset a merge changed to `bytes`, and whose fake engine's import catches up.
 * @param asset - The asset.
 * @param bytes - The bytes.
 * @returns A checkout whose asset a merge changed to `bytes`, and whose fake engine's import
 *   catches up.
 */
function checkoutReimporting(asset: Asset, bytes: string) {
  const f = checkoutImporting(asset)
  const name = basename(importBase(asset.source))
  f.write('fresh_cache.cfg', cache([]))
  f.write(`fresh_imports/${name}.${asset.ext}`, 'imported')
  f.write(`fresh_imports/${name}.md5`, md5Entry(bytes))
  f.write(asset.source, bytes)
  return f
}

/**
 * What doctor says to do next, empty when the checkout is ready.
 * @param readiness - The readiness.
 * @returns What doctor says to do next, empty when the checkout is ready.
 */
function nextStep(readiness: ReturnType<typeof importReadiness>): string {
  return readiness.ready ? '' : readiness.next
}

it('an asset whose import is current, or which is only touched, is not stale', () => {
  const f = checkoutImporting(hornet, colormap)
  expect(staleImports(f.ws)).toEqual([])
  // A checkout that rewrites a file with its old bytes makes it newer, but Godot keeps its import.
  f.write('hornet.glb', 'hornet v1')
  f.write('hornet.glb.import', importFile('hornet.glb', 'scn'))
  expect(staleImports(f.ws)).toEqual([])
})

it('an asset changed since its import, or missing from the cache, is stale', () => {
  const f = checkoutImporting(hornet, colormap)
  f.write('hornet.glb', 'hornet v2')
  f.write('art/colormap.png', 'blue')
  expect(staleImports(f.ws).toSorted()).toEqual(['art/colormap.png', 'hornet.glb'])
  f.write('hornet.glb', 'hornet v1')
  f.write('art/colormap.png', 'red')
  rmSync(join(f.ws.root, `${importBase('hornet.glb')}.scn`))
  rmSync(join(f.ws.root, `${importBase('art/colormap.png')}.md5`))
  expect(staleImports(f.ws).toSorted()).toEqual(['art/colormap.png', 'hornet.glb'])
})

it('an asset whose import settings a merge changed is stale, though its bytes are not', () => {
  const f = checkoutImporting(hornet)
  f.write('hornet.glb.import', `${importFile('hornet.glb', 'scn')}\n[params]\n\nscale=2.0\n`)
  expect(staleImports(f.ws)).toEqual(['hornet.glb'])
})

it('in place, an asset the file index has no settings for is stale once its .import file is newer', () => {
  const f = checkoutImporting(hornet)
  f.write('.godot/editor/filesystem_cache10', 'hash\n::res://::0\n')
  expect(staleImports(f.ws)).toEqual([])
  f.write('hornet.glb.import', importFile('hornet.glb', 'scn'))
  expect(staleImports(f.ws)).toEqual(['hornet.glb'])
})

// An import step compares the checkout with its job's private copy of the cache, whose .md5 files
// keep the checkout's times (#410).
it("a private copy of this checkout's cache keeps its times: only a source written since its import is hashed", () => {
  const f = checkoutImporting(hornet, colormap)
  const project = engineProject(runContext(f.ws), 'import_project')
  // Bytes other than the import's record, older than it: only a skipped hash finds the asset current.
  f.write('hornet.glb', 'hornet v2')
  ageSources(f.ws.root, [hornet])
  expect(staleImports(f.ws, { cacheRoot: project })).toEqual([])
  f.write('art/colormap.png', 'blue')
  expect(staleImports(f.ws, { cacheRoot: project })).toEqual(['art/colormap.png'])
})

it('a copied cache recorded as from another checkout, or from none, is hashed whatever its times', () => {
  const f = checkoutImporting(hornet)
  const project = engineProject(runContext(f.ws), 'import_project')
  f.write('hornet.glb', 'hornet v2')
  ageSources(f.ws.root, [hornet])
  recordCacheOrigin(project, `${f.ws.root}-other`)
  expect(staleImports(f.ws, { cacheRoot: project })).toEqual(['hornet.glb'])
  rmSync(join(project, cacheOriginPath))
  expect(staleImports(f.ws, { cacheRoot: project })).toEqual(['hornet.glb'])
})

it("in a staged tree, an asset the file index has no settings for is stale, whatever its .import file's time", () => {
  const f = checkoutImporting(hornet)
  f.write('.godot/editor/filesystem_cache10', 'hash\n::res://::0\n')
  // Older than its import, as a staged tree's content time is (verify/content-time.ts).
  expect(staleImports(f.ws, { vouched: new Map() })).toEqual(['hornet.glb'])
})

it("in a staged tree, a changed source older than its import is stale, as its time is its content's", () => {
  const f = checkoutImporting(hornet)
  f.write('hornet.glb', 'hornet v2')
  ageSources(f.ws.root, [hornet])
  expect(staleImports(f.ws, { vouched: new Map() })).toEqual(['hornet.glb'])
})

it('a staged source is taken as imported while it keeps the time vouched for it', () => {
  const f = checkoutImporting(hornet)
  // Bytes other than the import's record: only a skipped hash finds the asset current.
  f.write('hornet.glb', 'hornet v2')
  ageSources(f.ws.root, [hornet])
  const time = statSync(join(f.ws.root, 'hornet.glb')).mtimeMs / 1000
  const vouched = new Map([['hornet.glb', time]])
  expect(staleImports(f.ws, { vouched })).toEqual([])
  f.write('hornet.glb', 'hornet v2')
  expect(staleImports(f.ws, { vouched })).toEqual(['hornet.glb'])
})

it('a regenerated clip sidecar containing only import settings is stale', () => {
  const f = checkoutImporting(hornet)
  rmSync(join(f.ws.root, 'hornet.glb.import'))
  f.write(
    'hornet.glb.import',
    '[remap]\nimporter="animation_library"\n\n[params]\nanimation/fps=60\n',
  )
  expect(staleImports(f.ws)).toEqual(['hornet.glb'])
})

it('a rewritten .import file is stale even when its timestamp is preserved', () => {
  const f = checkoutImporting(hornet)
  const sidecar = join(f.ws.root, 'hornet.glb.import')
  const { atime, mtime } = statSync(sidecar)
  f.write('hornet.glb.import', `${importFile('hornet.glb', 'scn')}\n[params]\nscale=2.0\n`)
  utimesSync(sidecar, atime, mtime)
  expect(staleImports(f.ws)).toEqual(['hornet.glb'])
})

it('assets Godot skips or keeps, failed imports, and .gdignore assets are never stale', () => {
  const importText = importFile('hornet.glb', 'scn').replace('\npath=', '\nvalid=false\npath=')
  const hidden = { ...hornet, source: 'raw/hornet.glb' }
  const f = checkoutImporting({ ...hornet, importText }, hidden)
  f.write('raw/.gdignore', '')
  for (const importer of ['keep', 'skip']) {
    f.write(`${importer}.glb`, 'source')
    f.write(`${importer}.glb.import`, `[remap]\nimporter="${importer}"\n`)
  }
  for (const source of ['hornet.glb', 'raw/hornet.glb'])
    rmSync(join(f.ws.root, `${importBase(source)}.scn`))
  f.write('hornet.glb', 'hornet v2')
  expect(staleImports(f.ws)).toEqual([])
})

it('doctor names what readies a checkout: setup for LFS pointers, import for stale assets', () => {
  const f = checkoutImporting(hornet)
  expect(importReadiness(f.ws)).toEqual({ ready: true })
  f.write('hornet.glb', 'hornet v2')
  const stale = importReadiness(f.ws)
  expect(stale).toMatchObject({ ready: false, staleAssets: ['hornet.glb'] })
  expect(nextStep(stale)).toContain('godot-cli import')
  f.write('.gitattributes', '*.glb filter=lfs diff=lfs merge=lfs -text\n')
  f.write('hornet.glb', 'version https://git-lfs.github.com/spec/v1\noid sha256:4d7a\nsize 15491\n')
  const pointers = importReadiness(f.ws)
  expect(pointers).toMatchObject({ ready: false, lfsPointers: ['hornet.glb'] })
  expect(nextStep(pointers)).toContain('godot-cli setup')
})

withProcfs('stale assets fail fast, naming them, while an editor owns the cache', async () => {
  const f = checkoutImporting(hornet)
  f.write('hornet.glb', 'hornet v2')
  cleanup.push(await fakeEditor(f.ws.root))
  const ctx = { ws: f.ws, env: ownEnv(), signal: new AbortController().signal }
  const error = await ensureImportCache(ctx).catch((e: unknown) => e)
  expect(error).toMatchObject({ code: 'STALE_IMPORTS' })
  expect(String(error)).toContain('hornet.glb')
  expect(String(error)).toContain('godot-cli editor refresh')
})

/**
 * An engine run's context on the checkout, with the fake engine and a job of its own.
 * @param ws - The checkout.
 * @returns An engine run's context on the checkout, with the fake engine and a job of its own.
 */
function runContext(ws: Workspace) {
  const job = new Job(ws, 'fixture', {})
  cleanup.push(() => {
    job.finish('passed', null)
  })
  return {
    ws,
    env: { ...ownEnv(), GODOT: fakeEngine(ws.root), ENGINE_RUNTIME_JOB_DIR: job.directory },
    signal: new AbortController().signal,
    job,
  }
}

inNamespace('stale assets are imported before the run and reported', async () => {
  const f = checkoutReimporting(hornet, 'hornet v2')
  const ctx = runContext(f.ws)
  expect(await ensureImportCache(ctx)).toEqual({ imported: true, assets: ['hornet.glb'] })
  expect(staleImports(f.ws)).toEqual([])
  expect(existsSync(join(f.ws.root, cacheOriginPath))).toBe(false)
  expect(await ensureImportCache(ctx)).toBeNull()
})

inNamespace('an asset the import leaves stale is reported unresolved', async () => {
  const f = checkoutImporting(hornet)
  f.write('hornet.glb', 'hornet v2')
  f.write('fresh_cache.cfg', cache([]))
  f.write('import_skips', 'hornet.glb\n')
  expect(await ensureImportCache(runContext(f.ws))).toEqual({
    imported: true,
    assets: ['hornet.glb'],
    unresolved: ['hornet.glb'],
  })
})
