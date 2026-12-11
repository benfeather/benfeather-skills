// Engine runs mount gd/ as res://godot_cli_tools/, and import copies the private project's .godot
// back into the checkout. Any helper Godot's scan finds under the mount would land in the
// checkout's caches, naming a file the checkout lacks: a class_name in the global class cache
// (#172), every script in the UID and filesystem caches (#174). A .gdignore keeps a folder out of
// the scan, while -s and preload still load its scripts by path.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { expect, it } from 'vitest'

import { execute } from '../../src/core/operations.ts'
import { loadOperations } from '../../src/registry.ts'
import { packageRoot, useFixtures, withGodot } from '../support/fixtures.ts'

await loadOperations()

const gd = join(packageRoot, 'gd')
const fixtures = useFixtures()

/**
 * The scripts under a folder that Godot's scan reaches, by path under it.
 * @param dir - The folder.
 * @param at - Where it is.
 * @returns The scripts under a folder that Godot's scan reaches, by path under it.
 */
function scanned(dir: string, at = ''): string[] {
  if (existsSync(join(dir, '.gdignore'))) return []
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(at, entry.name)
    if (entry.isDirectory()) return scanned(join(dir, entry.name), path)
    return entry.name.endsWith('.gd') ? [path] : []
  })
}

it("Godot's scan reaches no script under the mounted helpers", () => {
  expect(existsSync(join(gd, 'script_runner.gd'))).toBe(true)
  expect(scanned(gd)).toEqual([])
})

withGodot("an import leaves the helpers out of the checkout's caches", async () => {
  const f = fixtures({
    'project.godot': 'config_version=5\n',
    'own.gd': 'class_name OwnClass\nextends RefCounted\n',
  })
  const result = await execute('import', {}, f.ws.root)
  expect(result.error).toBeNull()
  const cache = readFileSync(join(f.ws.root, '.godot/global_script_class_cache.cfg'), 'utf8')
  expect(cache).toContain('res://own.gd')
  expect(cache).not.toContain('res://godot_cli_tools/')
  // The UID cache is binary, holding each path as plain UTF-8, and the filesystem cache lists the
  // mount's folder apart from its files: match the bare folder name in both.
  const caches = ['.godot/uid_cache.bin', '.godot/editor/filesystem_cache10']
  const naming = (name: string) =>
    caches.filter((path) => readFileSync(join(f.ws.root, path), 'latin1').includes(name))
  expect(naming('own.gd')).toEqual(caches)
  expect(naming('godot_cli_tools')).toEqual([])
})
