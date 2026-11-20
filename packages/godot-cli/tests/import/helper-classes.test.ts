// Engine runs mount gd/ as res://godot_dev_tools/, and import copies the private project's .godot
// back into the checkout. A class_name Godot finds under the mount would land in the checkout's
// global class cache, naming a file the checkout lacks (#172). A .gdignore keeps a folder out of
// Godot's scan.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { expect, it } from 'vitest'

import { execute } from '../../src/core/operations.ts'
import '../../src/registry.ts'
import { isolation, packageRoot, useFixtures } from '../support/fixtures.ts'

const gd = join(packageRoot, 'gd')
const canRun = isolation && Bun.which(process.env['GODOT'] ?? 'godot') !== null
const fixtures = useFixtures()

/** The scripts under a folder that Godot's scan reaches, by path under it. */
function scanned(dir: string, at = ''): string[] {
  if (existsSync(join(dir, '.gdignore'))) return []
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(at, entry.name)
    if (entry.isDirectory()) return scanned(join(dir, entry.name), path)
    return entry.name.endsWith('.gd') ? [path] : []
  })
}

it('no script Godot scans under the mounted helpers declares a class_name', () => {
  const paths = scanned(gd)
  expect(paths).toContain('script_runner.gd')
  const global = /^class_name\s/mu
  expect(paths.filter((path) => global.test(readFileSync(join(gd, path), 'utf8')))).toEqual([])
})

it.skipIf(!canRun)(
  "an import leaves the helpers' classes out of the checkout's cache",
  async () => {
    const f = fixtures({
      'project.godot': 'config_version=5\n',
      'own.gd': 'class_name OwnClass\nextends RefCounted\n',
    })
    const result = await execute('import', {}, f.ws.root)
    expect(result.error).toBeNull()
    const cache = readFileSync(join(f.ws.root, '.godot/global_script_class_cache.cfg'), 'utf8')
    expect(cache).toContain('res://own.gd')
    expect(cache).not.toContain('res://godot_dev_tools/')
  },
)
