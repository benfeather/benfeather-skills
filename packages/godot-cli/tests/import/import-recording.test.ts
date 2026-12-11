// A private import's cache goes back into the checkout with Godot's file index last, so a copy cut
// short never leaves the index recording outputs the cache lacks (#341).
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { expect, it } from 'vitest'

import { bringBackImport, snapshotRecording } from '../../src/import/import-recording.ts'
import { fileIndexPath } from '../../src/import/state.ts'
import { useFixtures } from '../support/fixtures.ts'

const fixture = useFixtures()

const folders = new Set(['.godot', '.godot/editor', '.godot/imported'])
/**
 * Whether a path the copy visits is a file, not one of the folders it walks.
 * @param path - The path.
 * @returns Whether a path the copy visits is a file, not one of the folders it walks.
 */
const isFile = (path: string): boolean => !folders.has(path)

it("copies the private project's file index back after every other file", () => {
  const f = fixture()
  const project = fixture().ws.root
  for (const path of [fileIndexPath, '.godot/imported/a.png-x.ctex', '.godot/uid_cache.bin']) {
    mkdirSync(dirname(join(project, path)), { recursive: true })
    writeFileSync(join(project, path), path)
  }
  const seen: string[] = []
  bringBackImport(
    f.ws,
    project,
    { unchanged: new Map(), recording: [], planned: new Map(), ...snapshotRecording(project, []) },
    (source) => seen.push(source) > 0,
  )
  const files = seen
    .map((source) => source.slice(project.length + 1))
    .filter((path) => isFile(path))
  expect(files.at(-1)).toBe(fileIndexPath)
  expect(files.filter((file) => file === fileIndexPath)).toHaveLength(1)
  expect(files).toContain('.godot/imported/a.png-x.ctex')
})
