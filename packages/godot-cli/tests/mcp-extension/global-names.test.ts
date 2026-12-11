import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { expect, it } from 'vitest'
import { z } from 'zod'

import { execute } from '../../src/core/operations.ts'
import { loadOperations } from '../../src/registry.ts'
import { packageRoot, useFixtures, withGodot } from '../support/fixtures.ts'

await loadOperations()

// A project's global class wins over a script's own names: an inner class of the same name fails
// to compile ("hides a global script class"), and a type annotation naming a preloaded const takes
// the global class instead. The extension bundle and the helpers engine runs load run inside the
// user's project, so every type name they declare carries the GodotCli prefix (#164).
const gd = join(packageRoot, 'gd')
const extension = join(gd, 'mcp_extension')
const toolkit = join(packageRoot, 'tests', 'fixtures', 'godot-mcp-toolkit')
const fixtures = useFixtures()

/**
 * The scripts directly in a folder, by file name.
 * @param dir - The folder.
 * @returns The scripts directly in a folder, by file name.
 */
function scripts(dir: string): Record<string, string> {
  const names = readdirSync(dir).filter((name) => name.endsWith('.gd'))
  return Object.fromEntries(names.map((name) => [name, readFileSync(join(dir, name), 'utf8')]))
}

// The names the bundle and helpers used before #164, each of which a project could declare.
const oldNames = [
  'Holder',
  'Op',
  'PropertyInfo',
  'Sampler',
  'Common',
  'ClipDiff',
  'BoundSave',
  'Connections',
  'Link',
  'Move',
  'NodeRef',
  'NodeRefs',
  'PathRewrite',
  'Placement',
  'Plan',
  'ReplacePlan',
  'ReplaceSteps',
  'ResourceWrite',
  'SavedValues',
  'SaveProof',
  'ScenePaths',
  'SceneStates',
  'ShaderPins',
  'ToolkitReaders',
  'Transaction',
  'ValueChecks',
  'ValueFit',
]

// The toolkit's autoloads, as gd/tests/stubs stands them in for the GDScript tests.
const project = `config_version=5

[autoload]

MCPToolkitError="*res://stubs/mcp_toolkit_error.gd"
MCPToolkitSuccess="*res://stubs/mcp_toolkit_success.gd"
`

// The toolkit's classes the extension's main script names, as far as it compiles against them.
const toolkitClasses = {
  'stubs/extension.gd': '@tool\nclass_name MCPToolkitExtension\nextends RefCounted\n',
  'stubs/registry.gd': `class_name MCPToolkitCommandRegistry
extends RefCounted


func add(_name: String, _handler: Callable, _options: MCPToolkitExtensionOptions) -> void:
	pass
`,
  'stubs/options.gd': `class_name MCPToolkitExtensionOptions
extends RefCounted


func _init(_about: String) -> void:
	pass


func with_input_schema(_schema: Dictionary) -> MCPToolkitExtensionOptions:
	return self


func mark_destructive() -> MCPToolkitExtensionOptions:
	return self


func with_timeout_ms(_ms: int) -> MCPToolkitExtensionOptions:
	return self
`,
}

// The bundle as installed, and the helpers engine runs mount as res://godot_cli_tools/. Engine run
// reserves that folder, so they go under helpers/, with their preloads pointed there.
const files = {
  ...Object.fromEntries(
    Object.entries(scripts(extension)).map(([name, text]) => [
      `addons/godot_cli_mcp/${name}`,
      text,
    ]),
  ),
  ...Object.fromEntries(
    Object.entries(scripts(gd)).map(([name, text]) => [
      `helpers/${name}`,
      text.replaceAll('res://godot_cli_tools/', 'res://helpers/'),
    ]),
  ),
}
// The scripts the probe loads.
const loaded = Object.keys(files).map((path) => `res://${path}`)

// Loads each script, printing a LOAD line for each.
const probe = `extends SceneTree


func _initialize() -> void:
	for path: String in ${JSON.stringify(loaded)}:
		var script := load(path) as GDScript
		var is_loaded := script != null and script.can_instantiate()
		print("LOAD %s %s" % ["ok" if is_loaded else "FAIL", path])
	quit()
`

withGodot(
  "the bundle and helpers load in a project declaring their scripts' old names",
  async () => {
    const declared = oldNames.map((name): [string, string] => [
      `clash/${name}.gd`,
      `class_name ${name}\nextends RefCounted\n`,
    ])
    const toolkitFiles = ['contract/coerce.gd', 'contract/declared_type_fitter.gd'].map(
      (path): [string, string] => [
        `addons/godot_mcp_toolkit/${path}`,
        readFileSync(join(toolkit, path), 'utf8'),
      ],
    )
    const stubs = Object.entries(scripts(join(gd, 'tests', 'stubs'))).map(
      ([name, text]): [string, string] => [`stubs/${name}`, text],
    )
    const f = fixtures({
      'project.godot': project,
      'probe.gd': probe,
      ...toolkitClasses,
      ...files,
      ...Object.fromEntries([...declared, ...toolkitFiles, ...stubs]),
    })
    const forward = ['--path', '.', '-s', 'res://probe.gd']
    const result = await execute(
      'engine run',
      { forward, grep: '^(LOAD|SCRIPT ERROR)', allowErrors: true },
      f.ws.root,
    )
    expect(result.error).toBeNull()
    const { lines } = z.looseObject({ lines: z.array(z.string()) }).parse(result.data)
    expect(lines.filter((line) => !line.startsWith('LOAD ok'))).toEqual([])
    expect(lines).toHaveLength(loaded.length)
  },
)

it('every type name the bundle and helpers declare carries the GodotCli prefix', () => {
  const declaration = /^\s*(?:class|const|enum)\s+([A-Z]\w*[a-z]\w*)\b/gmu
  const names = [scripts(extension), scripts(gd)]
    .flatMap((found) => Object.values(found))
    .flatMap((text) => [...text.matchAll(declaration)].map((match) => match[1]))
  expect(names.length).toBeGreaterThan(0)
  expect(names.filter((name) => name?.startsWith('GodotCli') !== true)).toEqual([])
})
