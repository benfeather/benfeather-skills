// The GDScript godot-cli loads inside a user's project, as files of a fixture project that can
// compile it: the bundle installed in the project's addons, and the helpers engine runs mount.

import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { expect } from 'vitest'
import { z } from 'zod'

import { execute } from '../../src/core/operations.ts'
import { packageRoot } from './fixtures.ts'

const gd = join(packageRoot, 'gd')
const toolkit = join(packageRoot, 'tests', 'fixtures', 'godot-mcp-toolkit')

/**
 * The scripts under a folder, by path under it, those of the folders left out aside.
 * @param dir - The folder.
 * @param without - The folders in it left out.
 * @returns The scripts' text by path.
 */
function scripts(dir: string, without: readonly string[] = []): Record<string, string> {
  const paths = readdirSync(dir, { recursive: true, encoding: 'utf8' }).filter(
    (path) => path.endsWith('.gd') && !without.some((folder) => path.startsWith(`${folder}/`)),
  )
  return Object.fromEntries(paths.map((path) => [path, readFileSync(join(dir, path), 'utf8')]))
}

/**
 * The files under a folder of the project.
 * @param folder - The folder.
 * @param files - The files by path under it.
 * @returns The files by path in the project.
 */
const under = (folder: string, files: Readonly<Record<string, string>>): Record<string, string> =>
  Object.fromEntries(Object.entries(files).map(([path, text]) => [`${folder}/${path}`, text]))

/** The editor extension's scripts, by path under the folder that installs them. */
export const bundleScripts = scripts(join(gd, 'mcp_extension'))

/** The scripts engine runs mount at res://godot_cli_tools/, by path under it. */
export const helperScripts = scripts(gd, ['mcp_extension', 'tests'])

/**
 * Every injected script as a file of a project. Engine runs reserve godot_cli_tools, so the helpers
 * go under helpers/, with their preloads pointed there.
 * @param bundleFolder - Where the project holds the extension's scripts.
 * @returns The scripts by path in the project.
 */
export function injectedScripts(bundleFolder: string): Record<string, string> {
  const helpers = Object.entries(helperScripts).map(([path, text]): [string, string] => [
    path,
    text.replaceAll('res://godot_cli_tools/', 'res://helpers/'),
  ])
  return { ...under(bundleFolder, bundleScripts), ...under('helpers', Object.fromEntries(helpers)) }
}

/**
 * A stub of gd/tests as the toolkit declares it: a global class, where gd/tests has an autoload.
 * @param name - The class's name.
 * @param file - The stub's file.
 * @returns The stub's text.
 */
const globalClass = (name: string, file: string): string =>
  `class_name ${name}\n${readFileSync(join(gd, 'tests', 'stubs', file), 'utf8')}`

/** What the extension names of the toolkit: its real value readers, and stubs of its classes. */
export const toolkitFiles: Readonly<Record<string, string>> = {
  ...under(
    'addons/godot_mcp_toolkit',
    Object.fromEntries(
      ['contract/coerce.gd', 'contract/declared_type_fitter.gd'].map((path) => [
        path,
        readFileSync(join(toolkit, path), 'utf8'),
      ]),
    ),
  ),
  'stubs/error.gd': globalClass('MCPToolkitError', 'mcp_toolkit_error.gd'),
  'stubs/success.gd': globalClass('MCPToolkitSuccess', 'mcp_toolkit_success.gd'),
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

/**
 * A script that loads each script given and prints a line for each: LOAD ok or LOAD FAIL, and its
 * path.
 * @param paths - The scripts, by path in the project.
 * @param before - GDScript lines it runs first.
 * @returns The script's text, for engine run's -s.
 */
export const loadProbe = (
  paths: readonly string[],
  before: readonly string[] = [],
): string => `extends SceneTree


func _initialize() -> void:
	_run.call_deferred()


func _run() -> void:
${before.map((line) => `\t${line}\n`).join('')}	for path: String in ${JSON.stringify(paths.map((path) => `res://${path}`))}:
		var script := load(path) as GDScript
		var is_loaded := script != null and script.can_instantiate()
		print("LOAD %s %s" % ["ok" if is_loaded else "FAIL", path])
	quit()
`

/**
 * Runs the project's probe.gd, a loadProbe, headless.
 * @param root - The project.
 * @returns The lines it printed for the scripts, and Godot's script errors among them.
 */
export async function loadLines(root: string): Promise<string[]> {
  const result = await execute(
    'engine run',
    {
      forward: ['--path', '.', '-s', 'res://probe.gd'],
      grep: '^(LOAD|SCRIPT ERROR)',
      allowErrors: true,
    },
    root,
  )
  expect(result.error).toBeNull()
  return z.looseObject({ lines: z.array(z.string()) }).parse(result.data).lines
}
