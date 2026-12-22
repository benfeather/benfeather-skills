import { expect } from 'vitest'

import { loadOperations } from '../../src/registry.ts'
import { useFixtures, withGodot } from '../support/fixtures.ts'
import { injectedScripts, loadLines, loadProbe, toolkitFiles } from '../support/injected-scripts.ts'

await loadOperations()

const fixtures = useFixtures()

// The warning levels the coding-standards skill gives a Godot repo: untyped declarations are errors,
// and check types raises every warning the project leaves at Warn (1) to an error (2) too.
const strictProject = `config_version=5

[debug]

gdscript/warnings/untyped_declaration=2
`
const raiseWarnings = [
  'for property: Dictionary in ProjectSettings.get_property_list():',
  '	var key: String = property["name"]',
  '	if key.begins_with("debug/gdscript/warnings/") and is_same(ProjectSettings.get_setting(key), 1):',
  '		ProjectSettings.set_setting(key, 2)',
  // GDScript reads the levels again once the change is signalled, at the frame's end.
  'await process_frame',
  'await process_frame',
]

// Scripts these levels refuse, one by the project's own level and one by a raised one: they show
// the levels hold, without which every script would load.
const refused = {
  'refused/untyped.gd':
    'extends Node\n\n\nfunc run(list: Array) -> void:\n\tfor item in list:\n\t\tprint(item)\n',
  'refused/raised.gd': 'extends Node\n\n\nfunc run() -> int:\n\treturn 5 / 2\n',
}

// Godot refuses a script with an error-level warning, so one here breaks the command that injects
// it in every project set up this way (#171). The bundle goes outside addons/, whose warnings
// Godot ignores unless the project says otherwise.
withGodot(
  'every injected script loads in a project that treats GDScript warnings as errors',
  async () => {
    const injected = injectedScripts('bundle')
    const paths = [...Object.keys(refused), ...Object.keys(injected)]
    const f = fixtures({
      'project.godot': strictProject,
      'probe.gd': loadProbe(paths, raiseWarnings),
      ...toolkitFiles,
      ...injected,
      ...refused,
    })
    const lines = await loadLines(f.ws.root)
    // Sorted, as Godot's errors and the probe's lines reach the log apart.
    const failures = lines.filter((line) => !line.startsWith('LOAD ok')).toSorted()
    const names = Object.keys(refused).toSorted()
    expect(failures).toEqual([
      ...names.map((path) => `LOAD FAIL res://${path}`),
      ...names.map((): unknown => expect.stringContaining('Warning treated as error')),
    ])
    expect(lines.filter((line) => line.startsWith('LOAD '))).toHaveLength(paths.length)
  },
)
