import { mkdirSync, renameSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { expect, it } from 'vitest'

import { engineVersion } from '../../src/core/engine-version.ts'
import { useFixtures } from '../support/fixtures.ts'

const project = useFixtures()

/**
 * A checkout and an engine file `name` in it, and what each call reads as its version.
 * @param name - The file's name.
 * @param content - Its bytes.
 * @returns The file, a call that probes `version`, and how many times it did.
 */
function engine(name: string, content: string) {
  const { ws } = project()
  const path = join(ws.root, name)
  writeFileSync(path, content)
  let probes = 0
  const read = (version: string, executable: string | null = path) =>
    engineVersion(ws, executable, () => {
      probes++
      return Promise.resolve(version)
    })
  return { ws, path, read, probes: () => probes }
}

it("a Godot binary's version is read once, through a symlink too", async () => {
  const godot = engine('Godot', '\u007FELF')
  const link = join(godot.ws.root, 'latest')
  symlinkSync(godot.path, link)
  expect(await godot.read('4.7.2')).toBe('4.7.2')
  expect(await godot.read('other')).toBe('4.7.2')
  expect(await godot.read('other', link)).toBe('4.7.2')
  expect(godot.probes()).toBe(1)
})

it('another build in its place is asked again, whatever its size and times', async () => {
  const godot = engine('Godot', '\u007FELF')
  const old = new Date(1000)
  utimesSync(godot.path, old, old)
  await godot.read('4.7.2')
  const next = `${godot.path}.next`
  writeFileSync(next, '\u007FELG')
  utimesSync(next, old, old)
  renameSync(next, godot.path)
  expect(await godot.read('4.8.0')).toBe('4.8.0')
})

it.each([
  ['a script', 'godot', '#!/bin/sh\nexec some-godot "$@"\n'],
  ['a launcher of another name', 'version-manager', '\u007FELF'],
])('%s is asked every time', async (_, name, content) => {
  const { read } = engine(name, content)
  await read('4.7.2')
  expect(await read('4.8.0')).toBe('4.8.0')
})

it.each([null, '/gone/godot'])('an engine not found (%s) is asked every time', async (missing) => {
  const { read } = engine('godot', '\u007FELF')
  await read('4.7.2', missing)
  expect(await read('4.8.0', missing)).toBe('4.8.0')
})

it('a damaged record is replaced', async () => {
  const godot = engine('godot', '\u007FELF')
  mkdirSync(godot.ws.state, { recursive: true })
  writeFileSync(join(godot.ws.state, 'engine-version.json'), '{"file":')
  expect(await godot.read('4.7.2')).toBe('4.7.2')
  expect(await godot.read('other')).toBe('4.7.2')
})
