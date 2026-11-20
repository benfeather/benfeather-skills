import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

import { expect, it } from 'vitest'

import { execute } from '../../src/core/operations.ts'
import '../../src/registry.ts'
import { isolation, packageRoot, useFixtures } from '../support/fixtures.ts'

const gd = join(packageRoot, 'gd')
// The real engine runs these, so they skip where no Godot is on PATH, as in Nix's sandbox.
const canRun = isolation && Bun.which(process.env['GODOT'] ?? 'godot') !== null
const fixtures = useFixtures()

// gd/tests runs without godot_mcp_toolkit: its stubs stand in for the toolkit's classes as
// autoloads of their names, which a -s script reaches without the editor's class cache.
const project = `config_version=5

[autoload]

MCPToolkitError="*res://tests/stubs/mcp_toolkit_error.gd"
MCPToolkitSuccess="*res://tests/stubs/mcp_toolkit_success.gd"
MCPToolkitSafeSceneOps="*res://tests/stubs/mcp_toolkit_safe_scene_ops.gd"
`

/** Each file under a folder, keyed by its path under the project folder given. */
function filesUnder(dir: string, to: string): Record<string, string> {
  const paths = readdirSync(dir, { recursive: true, encoding: 'utf8' })
  return Object.fromEntries(
    paths
      .filter((path) => statSync(join(dir, path)).isFile())
      .map((path) => [join(to, path), readFileSync(join(dir, path), 'utf8')]),
  )
}

it.skipIf(!canRun)("the extension bundle's GDScript tests pass on the real engine", async () => {
  const f = fixtures({
    'project.godot': project,
    ...filesUnder(join(gd, 'mcp_extension'), 'addons/godot_dev_mcp'),
    ...filesUnder(join(gd, 'tests'), 'tests'),
  })
  const forward = ['--path', '.', '-s', 'res://tests/run.gd']
  const result = await execute('engine run', { forward, grep: '^TEST ' }, f.ws.root)
  // A failed run's error names its first error lines; a passing one's lines are the tests'.
  expect(result.error).toBeNull()
  const { lines } = result.data as { lines: string[] }
  expect(lines.filter((line) => line.startsWith('TEST FAIL'))).toEqual([])
  expect(lines).toContain('TEST PASS')
  // The runner finds its tests by name: a discovery that ran none would still print TEST PASS.
  expect(lines.filter((line) => line.startsWith('TEST ok')).length).toBeGreaterThanOrEqual(16)
})
