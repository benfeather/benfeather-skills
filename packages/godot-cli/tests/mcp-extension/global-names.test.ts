import { expect, it } from 'vitest'

import { loadOperations } from '../../src/registry.ts'
import { useFixtures, withGodot } from '../support/fixtures.ts'
import {
  bundleScripts,
  helperScripts,
  injectedScripts,
  loadLines,
  loadProbe,
  toolkitFiles,
} from '../support/injected-scripts.ts'

await loadOperations()

// A project's global class wins over a script's own names: an inner class of the same name fails
// to compile ("hides a global script class"), and a type annotation naming a preloaded const takes
// the global class instead. The extension bundle and the helpers engine runs load run inside the
// user's project, so every type name they declare carries the GodotCli prefix (#164).
const fixtures = useFixtures()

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

// The bundle as installed, and the helpers engine runs mount.
const files = injectedScripts('addons/godot_cli_mcp')
withGodot(
  "the bundle and helpers load in a project declaring their scripts' old names",
  async () => {
    const declared = oldNames.map((name): [string, string] => [
      `clash/${name}.gd`,
      `class_name ${name}\nextends RefCounted\n`,
    ])
    const f = fixtures({
      'project.godot': 'config_version=5\n',
      'probe.gd': loadProbe(Object.keys(files)),
      ...toolkitFiles,
      ...files,
      ...Object.fromEntries(declared),
    })
    const lines = await loadLines(f.ws.root)
    expect(lines.filter((line) => !line.startsWith('LOAD ok'))).toEqual([])
    expect(lines).toHaveLength(Object.keys(files).length)
  },
)

it('every type name the bundle and helpers declare carries the GodotCli prefix', () => {
  const declaration = /^\s*(?:class|const|enum)\s+([A-Z]\w*[a-z]\w*)\b/gmu
  const names = [bundleScripts, helperScripts]
    .flatMap((found) => Object.values(found))
    .flatMap((text) => [...text.matchAll(declaration)].map((match) => match[1]))
  expect(names.length).toBeGreaterThan(0)
  expect(names.filter((name) => name?.startsWith('GodotCli') !== true)).toEqual([])
})
