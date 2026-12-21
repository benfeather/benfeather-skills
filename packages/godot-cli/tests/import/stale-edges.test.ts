// What the import cache's staleness and readiness read where the cache is partial or missing.
import { rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { expect, it } from 'vitest'

import { cacheEntry } from '../../src/import/import-output.ts'
import { importReadiness, staleImports } from '../../src/import/state.ts'
import { ageSources, importedAssets, importFile } from '../support/import-fixture.ts'
import { useFixtures } from '../support/fixtures.ts'

const setup = useFixtures()
const asset = { source: 'model.glb', ext: 'scn', bytes: 'model', cached: 'model' }

it("without Godot's file index, an import file older than its import stands; one with no source is never stale", () => {
  const files = importedAssets([asset])
  delete files['.godot/editor/filesystem_cache10']
  const f = setup({ ...files, 'gone.glb.import': importFile('gone.glb', 'scn') })
  ageSources(f.ws.root, [asset])
  expect(staleImports(f.ws)).toEqual([])
})

it('a checkout with no import cache is told to run setup', () => {
  const f = setup({ 'project.godot': '[application]\n' })
  rmSync(join(f.ws.root, '.godot'), { recursive: true, force: true })
  expect(importReadiness(f.ws)).toEqual({
    ready: false,
    next: 'Run godot-cli setup: the checkout has no import cache.',
  })
})

it('an asset younger than its import is hashed once, then stands until it is written again', () => {
  const f = setup(importedAssets([asset]))
  const entry = join(f.ws.root, cacheEntry(asset.source))
  const source = join(f.ws.root, asset.source)
  // As in a new worktree: the cache is older than the files git wrote beside it.
  utimesSync(entry, 1, 1)
  utimesSync(source, 2, 2)
  expect(staleImports(f.ws)).toEqual([])
  expect(statSync(entry).mtimeMs).toBeGreaterThan(statSync(source).mtimeMs)
  writeFileSync(source, 'another model')
  expect(staleImports(f.ws)).toEqual([asset.source])
})
