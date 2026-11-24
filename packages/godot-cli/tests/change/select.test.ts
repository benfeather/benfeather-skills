import { git } from 'dev-runtime'
import { expect, it } from 'vitest'

import { selectByChange, type Selection, type Targets } from '../../src/change/select.ts'
import { targets } from '../../src/change/targets.ts'
import { execute } from '../../src/core/operations.ts'
import { runTests } from '../../src/game-tests/run-tests.ts'
import '../../src/registry.ts'
import { useFixtures } from '../support/fixtures.ts'
import { godotProject, projectTests } from './project.ts'

const fixture = useFixtures()

const contextOf = (f: ReturnType<typeof fixture>) => ({
  ws: f.ws,
  signal: new AbortController().signal,
  env: {},
})

/** The tests the fixture's uncommitted change (or the change since `since`) selects. */
function testsAfter(
  edit: (f: ReturnType<typeof fixture>) => void,
  since?: string,
): Selection<string> & { f: ReturnType<typeof fixture> } {
  const f = fixture(godotProject)
  edit(f)
  const flags = since === undefined ? { changed: true } : { since }
  const selection = selectByChange(contextOf(f), flags, targets.tests)
  if (selection === undefined) throw new Error('a change flag selects')
  return { ...selection, f }
}

it('a change runs the tests that load it, and the line says why the rest are skipped', () => {
  const torch = testsAfter((f) => f.write('items/torch.gd', 'class_name Torch\nextends Node3D\n'))
  expect(torch.names).toEqual(['tests/run_test.gd'])
  expect(torch.line).toMatch(/^1 of 2 tests: .*items\/torch\.gd/u)
  // A test changed runs itself; a script no test loads runs none, and the line names it.
  const test = testsAfter((f) => f.write('tests/clock_test.gd', 'extends SceneTree\n'))
  expect(test.names).toEqual(['tests/clock_test.gd'])
  const unused = testsAfter((f) => f.write('levels/new.gd', 'extends Node\n'))
  expect(unused.names).toEqual([])
  expect(unused.line).toMatch(/no test reads levels\/new\.gd/u)
})

it('a file the autoloads load runs every test', () => {
  const names = testsAfter((f) => f.write('game/names.gd', 'extends Object\n'))
  expect(names.names).toEqual(projectTests)
  expect(names.reason).toMatch(/game\/names\.gd/u)
})

it('a deleted script runs every test; a deleted page or ignored file runs none, naming them', () => {
  const gone = testsAfter((f) => git(f.ws.root, ['rm', '-q', 'items/clock.gd']))
  expect(gone.names).toEqual(projectTests)
  expect(gone.line).toMatch(/^all 2 tests: items\/clock\.gd was deleted/u)
  const page = testsAfter((f) => git(f.ws.root, ['rm', '-q', 'notes.md', 'docs/concept.gd']))
  expect(page.names).toEqual([])
  expect(page.reason).toMatch(/Godot loads none of: .*notes\.md/u)
})

it('an empty --changed says there are no uncommitted changes and names --since', () => {
  const clean = testsAfter(() => undefined)
  expect(clean.names).toEqual([])
  expect(clean.reason).toMatch(/no uncommitted changes.*--since/u)
})

it("--since selects by a committed branch's change, judging a class_name against the base", () => {
  const f = fixture(godotProject)
  const base = git(f.ws.root, ['rev-parse', 'HEAD'])
  f.write('items/torch.gd', 'class_name Torch\nextends Node3D\n')
  git(f.ws.root, ['commit', '-qam', 'torch'])
  const ctx = contextOf(f)
  expect(selectByChange(ctx, { changed: true }, targets.tests)?.names).toEqual([])
  expect(selectByChange(ctx, { since: base }, targets.tests)?.names).toEqual(['tests/run_test.gd'])
  f.write('items/torch.gd', 'class_name Lamp\nextends Node3D\n')
  git(f.ws.root, ['commit', '-qam', 'lamp'])
  expect(selectByChange(ctx, { since: base }, targets.tests)?.reason).toMatch(/class_name/u)
  expect(selectByChange(ctx, {}, targets.tests)).toBeUndefined()
})

it('test refuses names beside --since, both flags, and a ref naming no commit', async () => {
  const f = fixture(godotProject)
  const both = await execute('test', { names: ['run'], since: 'HEAD' }, f.ws.root)
  expect(both.error?.code).toBe('INVALID_ARGUMENT')
  const flags = await execute('test', { changed: true, since: 'HEAD' }, f.ws.root)
  expect(flags.error?.code).toBe('INVALID_ARGUMENT')
  const unknown = await execute('test', { since: 'no-such-ref' }, f.ws.root)
  expect(unknown.error?.message).toMatch(/^no-such-ref names no commit/u)
})

it('no test selected starts no Godot', async () => {
  const f = fixture(godotProject)
  const ctx = contextOf(f)
  const selection = selectByChange(ctx, { changed: true }, targets.tests)
  const result = (await runTests(ctx, [], selection)) as { passed: number; note: string }
  expect(result.passed).toBe(0)
  expect(result.note).toMatch(/^ran 0 of 2 tests: no uncommitted changes/u)
})

it("an extension's own targets select through selectByChange", () => {
  const f = fixture(godotProject)
  f.write('items/clock.gd', 'class_name Clock\nextends Node3D\n')
  // Levels read the items folder: a change there selects them, and the line uses their noun.
  const levels: Targets<string> = {
    noun: 'level',
    candidates: () => ['forest', 'cave'],
    reads: (level) => ({ has: (path) => level === 'cave' && path.startsWith('items/') }),
  }
  const selection = selectByChange(contextOf(f), { changed: true }, levels)
  expect(selection?.names).toEqual(['cave'])
  expect(selection?.line).toMatch(/^1 of 2 levels: /u)
})
