import { git, type Workspace } from '@benfeather-skills/engine-runtime'
import { expect, it } from 'vitest'

import type { ChangeFlags } from '../../src/change/flags.ts'
import { selectByChange, type Targets } from '../../src/change/select.ts'
import { targets } from '../../src/change/targets.ts'
import { execute } from '../../src/core/operations.ts'
import { runTests } from '../../src/game-tests/run-tests.ts'
import { loadOperations } from '../../src/registry.ts'
import { useFixtures } from '../support/fixtures.ts'
import { editing, projectTests, type Edit } from './project.ts'

await loadOperations()

const edit = editing(useFixtures())

const contextOf = (ws: Workspace) => ({ ws, signal: new AbortController().signal, env: {} })

/**
 * What the flags select among the targets (the tests by default) after `change`.
 * @param change - The change.
 * @param flags - The flags.
 * @param among - The among.
 * @returns What the flags select among the targets.
 */
function selected(change: Edit, flags?: ChangeFlags, among = targets.tests) {
  return selectByChange(contextOf(edit(change).ws), flags ?? { changed: true }, among)
}

it('a change runs the tests that load it, and the line says why the rest are skipped', () => {
  const torch = selected({ write: { 'items/torch.gd': 'class_name Torch\nextends Node3D\n' } })
  expect(torch?.names).toEqual(['tests/run_test.gd'])
  expect(torch?.line).toMatch(/^1 of 2 tests: .*items\/torch\.gd/u)
  // A test changed runs itself; a script that picks no test runs none, and the line names it.
  const test = selected({ write: { 'tests/clock_test.gd': 'extends SceneTree\n' } })
  expect(test?.names).toEqual(['tests/clock_test.gd'])
  const unused = selected({ write: { 'levels/new.gd': 'extends Node\n' } })
  expect(unused?.names).toEqual([])
  expect(unused?.line).toMatch(/no test is picked by levels\/new\.gd/u)
})

it('a file the autoloads load runs every test', () => {
  const names = selected({ write: { 'game/names.gd': 'extends Object\n' } })
  expect(names?.names).toEqual(projectTests)
  expect(names?.reason).toMatch(/game\/names\.gd/u)
})

it('a deleted script runs the tests that loaded it; a deleted page or ignored file runs none', () => {
  const gone = selected({ git: [['rm', '-q', 'items/clock.gd']] })
  expect(gone?.names).toEqual(['tests/clock_test.gd'])
  expect(gone?.line).toMatch(/^1 of 2 tests: .*items\/clock\.gd/u)
  const page = selected({ git: [['rm', '-q', 'notes.md', 'docs/concept.gd']] })
  expect(page?.names).toEqual([])
  expect(page?.reason).toMatch(/Godot loads none of: .*notes\.md/u)
})

it('removing or adding a .gdignore runs every test, by --changed and by --since (#264)', () => {
  for (const change of [
    { git: [['rm', '-q', 'docs/.gdignore']] },
    { write: { 'levels/.gdignore': '' } },
  ]) {
    const f = edit(change)
    const base = git(f.ws.root, ['rev-parse', 'HEAD'])
    const ctx = contextOf(f.ws)
    expect(selectByChange(ctx, { changed: true }, targets.tests)?.names).toEqual(projectTests)
    git(f.ws.root, ['add', '-A'])
    git(f.ws.root, ['commit', '-qm', 'gdignore'])
    expect(selectByChange(ctx, { since: base }, targets.tests)?.names).toEqual(projectTests)
  }
})

it('an empty --changed says there are no uncommitted changes and names --since', () => {
  const clean = selected({})
  expect(clean?.names).toEqual([])
  expect(clean?.reason).toMatch(/no uncommitted changes.*--since/u)
})

it("--since selects by a committed branch's change, judging a class_name against the base", () => {
  const f = edit({})
  const base = git(f.ws.root, ['rev-parse', 'HEAD'])
  const ctx = contextOf(f.ws)
  f.write('items/torch.gd', 'class_name Torch\nextends Node3D\n')
  git(f.ws.root, ['commit', '-qam', 'torch'])
  expect(selectByChange(ctx, { changed: true }, targets.tests)?.names).toEqual([])
  expect(selectByChange(ctx, { since: base }, targets.tests)?.names).toEqual(['tests/run_test.gd'])
  f.write('items/torch.gd', 'class_name Lamp\nextends Node3D\n')
  git(f.ws.root, ['commit', '-qam', 'lamp'])
  expect(selectByChange(ctx, { since: base }, targets.tests)?.reason).toMatch(/class_name/u)
  expect(selectByChange(ctx, {}, targets.tests)).toBeUndefined()
})

it('test refuses names beside --since, both flags, and a ref naming no commit', async () => {
  const { root } = edit({}).ws
  const both = await execute('test', { names: ['run'], since: 'HEAD' }, root)
  expect(both.error?.code).toBe('INVALID_ARGUMENT')
  const flags = await execute('test', { changed: true, since: 'HEAD' }, root)
  expect(flags.error?.code).toBe('INVALID_ARGUMENT')
  const unknown = await execute('test', { since: 'no-such-ref' }, root)
  expect(unknown.error?.message).toMatch(/^no-such-ref names no commit/u)
})

it('no test selected starts no Godot', async () => {
  const ctx = contextOf(edit({}).ws)
  const result = await runTests(
    ctx,
    [],
    (now) => selectByChange(now, { changed: true }, targets.tests),
    {},
  )
  expect(result).toMatchObject({ verdict: { outcome: 'nothing ran' } })
  expect(JSON.stringify(result)).toMatch(/"ran 0 of 2 tests: no uncommitted changes/u)
})

it("an extension's own targets select through selectByChange", () => {
  // Each folder reads the files under it: a change there selects it, and the line uses the noun.
  const folders: Targets<string> = {
    noun: 'folder',
    candidates: () => ['items', 'trees'],
    reads: (folder) => ({ has: (path) => path.startsWith(`${folder}/`) }),
  }
  const change = { write: { 'items/clock.gd': 'class_name Clock\nextends Node3D\n' } }
  const selection = selected(change, { changed: true }, folders)
  expect(selection?.names).toEqual(['items'])
  expect(selection?.line).toMatch(/^1 of 2 folders: /u)
})

it('--changed checks every changed script a full check would, those Godot never loads too', () => {
  const ignored = { 'docs/concept.gd': 'extends Node3D\n' }
  // A doc beside it is no script, so a .gdignore'd script alone selects itself.
  const alone = selected(
    { write: { ...ignored, 'notes.md': '# More\n' } },
    undefined,
    targets.scripts,
  )
  expect(alone?.names).toEqual(['docs/concept.gd'])
  const both = { ...ignored, 'items/torch.gd': 'class_name Torch\nextends Node3D\n' }
  const mixed = selected({ write: both }, undefined, targets.scripts)
  expect(mixed?.names.toSorted()).toEqual(['docs/concept.gd', 'items/torch.gd'])
  // A change to no script still checks none.
  expect(
    selected({ write: { 'notes.md': '# More\n' } }, undefined, targets.scripts)?.names,
  ).toEqual([])
})
