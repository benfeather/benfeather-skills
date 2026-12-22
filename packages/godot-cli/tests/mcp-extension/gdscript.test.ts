import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

import { ownEnv } from '@benfeather-skills/engine-runtime'
import { expect, it } from 'vitest'
import { z } from 'zod'

import { execute } from '../../src/core/operations.ts'
import { serverVersion } from '../../src/mcp/addon.ts'
import { loadOperations } from '../../src/registry.ts'
import { drawing, drawnRender, onLinux, packageRoot, useFixtures } from '../support/fixtures.ts'

await loadOperations()

const gd = join(packageRoot, 'gd')
// The toolkit's own value readers, copied from the release matching the pinned MCP server, so
// resource_write's tests fit values through the real coerce and declared-type fitter.
const toolkit = join(packageRoot, 'tests', 'fixtures', 'godot-mcp-toolkit')
// The real engine runs these, so they skip where no Godot is on PATH or nothing can draw. They
// draw: headless, the rendering server answers null for every shader uniform's default,
// so a ShaderMaterial pins nothing and its tests would prove nothing.
const missing = [
  ...(drawing ? [] : ["Xvfb or a Mac's desktop session, off the network"]),
  ...[ownEnv()['GODOT'] ?? 'godot'].filter((tool) => Bun.which(tool) === null),
]
const withEngine = onLinux(missing.length === 0, missing.join(', '))
// The dev shell, where CI's engine-tests job runs, gives them Godot, Xvfb and lavapipe, and CI
// sets this so a sandbox that loses one fails here rather than skipping them quietly.
const required = ownEnv()['GODOT_CLI_ENGINE_TESTS'] === 'required'
const fixtures = useFixtures()

// gd/tests runs without the rest of godot_mcp_toolkit: its stubs stand in for the toolkit's classes as
// autoloads of their names, which a -s script reaches without the editor's class cache.
const project = `config_version=5

[autoload]

MCPToolkitError="*res://tests/stubs/mcp_toolkit_error.gd"
MCPToolkitSuccess="*res://tests/stubs/mcp_toolkit_success.gd"
`

/**
 * Each file under a folder, keyed by its path under the project folder given.
 * @param dir - The folder.
 * @param to - Where it ends.
 * @returns Each file under a folder, keyed by its path under the project folder given.
 */
function filesUnder(dir: string, to: string): Record<string, string> {
  const paths = readdirSync(dir, { recursive: true, encoding: 'utf8' })
  return Object.fromEntries(
    paths
      .filter((path) => statSync(join(dir, path)).isFile())
      .map((path) => [join(to, path), readFileSync(join(dir, path), 'utf8')]),
  )
}

it.runIf(required)('the engine tests run where GODOT_CLI_ENGINE_TESTS requires them', () => {
  expect(missing).toEqual([])
})

withEngine("the extension bundle's GDScript tests pass on the real engine", async () => {
  const f = fixtures({
    'project.godot': project,
    ...filesUnder(join(gd, 'mcp_extension'), 'addons/godot_cli_mcp'),
    ...filesUnder(join(gd, 'tests'), 'tests'),
    ...filesUnder(toolkit, 'addons/godot_mcp_toolkit'),
  })
  // Nix's sandbox has no sound server or card, where Godot's PulseAudio and ALSA drivers log errors
  const forward = ['--audio-driver', 'Dummy', '--path', '.', '-s', 'res://tests/run.gd']
  const result = await execute(
    'engine run',
    // The toolkit's readers load a Resource path to check it, so a missing one logs Godot's own
    // errors; the run allows those and the test holds them to the paths the tests leave missing.
    { forward, grep: '^(TEST |ERROR|SCRIPT ERROR)', render: drawnRender, allowErrors: true },
    f.ws.root,
  )
  // A failed run's error names its first error lines; a passing one's lines are the tests'.
  expect(result.error).toBeNull()
  const { lines } = z.looseObject({ lines: z.array(z.string()) }).parse(result.data)
  expect(lines.filter((line) => line.startsWith('TEST FAIL'))).toEqual([])
  const errors = lines.filter((line) => !line.startsWith('TEST '))
  expect(errors.filter((line) => !/^ERROR: .*res:\/\/(tests\/)?gone\.tres/u.test(line))).toEqual([])
  expect(lines).toContain('TEST PASS')
  // The runner finds its tests by name: a discovery that ran none would still print TEST PASS.
  expect(lines.filter((line) => line.startsWith('TEST ok')).length).toBeGreaterThanOrEqual(38)
})

it("the toolkit's copied readers are the pinned MCP server's release", () => {
  // A server upgrade needs the readers recopied from its release's addons/godot_mcp_toolkit/.
  const cfg = readFileSync(join(toolkit, 'plugin.cfg'), 'utf8')
  expect(/^version="([^"]*)"/mu.exec(cfg)?.[1]).toBe(serverVersion())
})
