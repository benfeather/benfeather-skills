// The files godot-cli reads from the worktree to run merge's checks (the profile, the scenario
// manifest, its runner and drivers) must be the checked commit's own: never one git ignores there,
// nor one that differs from the commit's.
import { rmSync } from 'node:fs'
import { join } from 'node:path'

import { git } from '@benfeather-skills/engine-runtime'
import { expect, it } from 'vitest'
import { z } from 'zod'

import { assertInputsCommitted } from '../../../src/extensions/merge/merge-inputs.ts'
import { useFixtures } from '../../support/fixtures.ts'

const setup = useFixtures()

const recipe = {
  script: 'tests/scenarios/hive.gd',
  args: [],
  alone: true,
  early: 0,
  late: '',
  lateWait: 1,
}

/**
 * A committed fixture with a manifest of one recipe, and its HEAD's tree then.
 * @returns A committed fixture with a manifest of one recipe, and its HEAD's tree then.
 */
function committed() {
  const f = setup({
    'project.godot': '[application]\n',
    'tests/scenarios/recipes.json': JSON.stringify({ hive: recipe }),
    'tests/scenarios/drive.gd': 'extends SceneTree\n',
    'tests/scenarios/hive.gd': 'extends Node\n',
  })
  const tree = () => git(f.ws.root, ['rev-parse', 'HEAD^{tree}'])
  return { f, tree }
}

const refused = (files: readonly string[]): unknown =>
  expect.objectContaining({
    code: 'INPUT_NOT_COMMITTED',
    details: expect.objectContaining({ files }) as unknown,
  })

it("the commit's own profile, manifest, runner and drivers pass", () => {
  const { f, tree } = committed()
  expect(() => {
    assertInputsCommitted(f.ws.root, tree())
  }).not.toThrow()
})

it('a committed profile with no scenarios checks the profile alone', () => {
  const { f } = committed()
  f.write('godot-cli.json', '{"version":1}\n')
  git(f.ws.root, ['commit', '-qam', 'No scenarios'])
  f.write('tests/scenarios/drive.gd', 'extends Node\n')
  expect(() => {
    assertInputsCommitted(f.ws.root, git(f.ws.root, ['rev-parse', 'HEAD^{tree}']))
  }).not.toThrow()
})

it('a profile git ignores, which could swap GUT for a tests.command, is refused', () => {
  const { f, tree } = committed()
  const profile = git(f.ws.root, ['show', 'HEAD:godot-cli.json'])
  git(f.ws.root, ['rm', '-q', '--cached', 'godot-cli.json'])
  f.write('.gitignore', '.tmp/\ngodot-cli.json\n')
  git(f.ws.root, ['commit', '-qam', 'Profile kept local'])
  f.write('godot-cli.json', JSON.stringify({ ...JSON.parse(profile), tests: { command: 'true' } }))
  expect(() => {
    assertInputsCommitted(f.ws.root, tree())
  }).toThrow(refused(['godot-cli.json (not in the commit: ignored or untracked)']))
})

it("a profile that differs from the commit's is refused", () => {
  const { f, tree } = committed()
  const pinned = tree()
  f.write('godot-cli.json', '{"version":1}\n')
  expect(() => {
    assertInputsCommitted(f.ws.root, pinned)
  }).toThrow(refused(["godot-cli.json (differs from the commit's)"]))
})

it('a recipe whose driver git ignores is refused, naming it', () => {
  const { f, tree } = committed()
  const recipes = { hive: recipe, draft: { ...recipe, script: '.tmp/draft.gd' } }
  f.write('tests/scenarios/recipes.json', JSON.stringify(recipes))
  git(f.ws.root, ['commit', '-qam', 'Draft recipe'])
  f.write('.tmp/draft.gd', 'extends Node\n')
  expect(() => {
    assertInputsCommitted(f.ws.root, tree())
  }).toThrow(refused(['.tmp/draft.gd (not in the commit: ignored or untracked)']))
})

it('a recipe whose driver lies in .godot/, which no commit holds, is refused', () => {
  const { f, tree } = committed()
  const recipes = { hive: recipe, cached: { ...recipe, script: '.godot/draft.gd' } }
  f.write('tests/scenarios/recipes.json', JSON.stringify(recipes))
  git(f.ws.root, ['commit', '-qam', 'Cached recipe'])
  f.write('.godot/draft.gd', 'extends Node\n')
  expect(() => {
    assertInputsCommitted(f.ws.root, tree())
  }).toThrow(refused(['.godot/draft.gd (not in the commit: ignored or untracked)']))
})

it('a committed driver whose name holds a tab is read by its whole name', () => {
  const { f, tree } = committed()
  const recipes = { hive: recipe, tabbed: { ...recipe, script: 'tests/scenarios/tab\there.gd' } }
  f.write('tests/scenarios/tab\there.gd', 'extends Node\n')
  f.write('tests/scenarios/recipes.json', JSON.stringify(recipes))
  git(f.ws.root, ['add', '-A'])
  git(f.ws.root, ['commit', '-qm', 'Tabbed driver'])
  expect(() => {
    assertInputsCommitted(f.ws.root, tree())
  }).not.toThrow()
})

it('a committed driver missing from disk, where git sees no change (skip-worktree), is refused', () => {
  const { f, tree } = committed()
  git(f.ws.root, ['update-index', '--skip-worktree', 'tests/scenarios/hive.gd'])
  rmSync(join(f.ws.root, 'tests/scenarios/hive.gd'))
  expect(() => {
    assertInputsCommitted(f.ws.root, tree())
  }).toThrow(refused(['tests/scenarios/hive.gd (in the commit, missing from disk)']))
})

it('a res:// manifest resolves as the loader resolves it, so an uncommitted edit is refused', () => {
  const { f, tree } = committed()
  const profile = z
    .looseObject({ scenarios: z.looseObject({ manifest: z.string() }) })
    .parse(JSON.parse(git(f.ws.root, ['show', 'HEAD:godot-cli.json'])))
  profile.scenarios.manifest = `res://${profile.scenarios.manifest}`
  f.write('godot-cli.json', JSON.stringify(profile))
  git(f.ws.root, ['commit', '-qam', 'res:// manifest'])
  const pinned = tree()
  f.write('tests/scenarios/recipes.json', JSON.stringify({ hive: recipe, other: recipe }))
  expect(() => {
    assertInputsCommitted(f.ws.root, pinned)
  }).toThrow(refused(["tests/scenarios/recipes.json (differs from the commit's)"]))
})

it('a folder at an input path is not a committed file', () => {
  const { f, tree } = committed()
  const recipes = { hive: { ...recipe, script: 'tests/scenarios' } }
  f.write('tests/scenarios/recipes.json', JSON.stringify(recipes))
  git(f.ws.root, ['commit', '-qam', 'Folder driver'])
  expect(() => {
    assertInputsCommitted(f.ws.root, tree())
  }).toThrow(refused(['tests/scenarios (not in the commit: ignored or untracked)']))
})
