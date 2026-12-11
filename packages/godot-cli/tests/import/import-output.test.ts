// Whether an import gave a source fresh output of its own, against the snapshot taken before it.
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { expect, it } from 'vitest'

import { cacheEntry, freshImport, snapshotImports } from '../../src/import/import-output.ts'
import { useFixtures } from '../support/fixtures.ts'

const setup = useFixtures()

/**
 * Writes a file of the project, making its folder.
 *
 * @param project - The project's root.
 * @param path - The file, by its path in the project.
 * @param text - What it holds.
 */
function put(project: string, path: string, text: string): void {
  mkdirSync(dirname(join(project, path)), { recursive: true })
  writeFileSync(join(project, path), text)
}

it('a source the snapshot never took, or one without its .import file, has no fresh import', () => {
  const project = setup({ 'art/a.png': 'png' }).ws.root
  const before = snapshotImports(project, ['art/a.png'])
  expect(freshImport(project, 'art/a.png', before)).toBe(false)
  put(project, 'art/b.png.import', '[remap]\n')
  expect(freshImport(project, 'art/b.png', before)).toBe(false)
})

it('an import whose output lies outside its own import base is not fresh', () => {
  const project = setup({ 'art/a.png': 'png' }).ws.root
  const before = snapshotImports(project, ['art/a.png'])
  put(project, 'art/a.png.import', '[remap]\ndest_files=["res://art/a.res"]\n')
  put(project, 'art/a.res', 'output')
  put(project, cacheEntry('art/a.png'), 'md5')
  expect(freshImport(project, 'art/a.png', before)).toBe(false)
})

it('an import whose output is missing after it ran is not fresh', () => {
  const project = setup({ 'art/a.png': 'png' }).ws.root
  const before = snapshotImports(project, ['art/a.png'])
  const output = `${cacheEntry('art/a.png').replace(/\.md5$/u, '')}.ctex`
  put(project, 'art/a.png.import', `[remap]\ndest_files=["res://${output}"]\n`)
  put(project, cacheEntry('art/a.png'), 'md5')
  expect(freshImport(project, 'art/a.png', before)).toBe(false)
})
