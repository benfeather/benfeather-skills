import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { expect, test } from 'vitest'

import { git } from '../src/core/context.ts'
import { reachNote, runTests } from '../src/operations/gate-tests.ts'
import { referenceGraph } from '../src/operations/reference-graph.ts'
import { changeSelection, type Change, testReach } from '../src/operations/test-reach.ts'
import { useFixtures } from './fixtures.ts'

const fixture = useFixtures()

// A project of two tests: one loads the torch through the run, one only the clock; the Lobby
// autoload loads the crew's names.
const project = {
  'project.godot': '[autoload]\nLobby="*res://game/lobby.gd"\n',
  'game/lobby.gd': 'extends Node\nconst Names := preload("res://game/names.gd")\n',
  'game/names.gd': 'extends RefCounted\n',
  'game/run.gd': 'class_name Run\nextends Node\nvar torch: Torch\n',
  'items/torch.gd': 'class_name Torch\nextends Node\n',
  'items/torch.gd.uid': 'uid://torch\n',
  'items/clock.gd': 'class_name Clock\nextends Node\n',
  'levels/unused.gd': 'extends Node\n',
  'tests/run_test.gd': 'extends SceneTree\nvar run: Run\n',
  'tests/clock_test.gd': 'extends SceneTree\nvar clock: Clock\n',
  'docs/page.md': '# Page\n',
  'docs/.gdignore': '',
}
const tests = ['tests/clock_test.gd', 'tests/run_test.gd']

function reach(changes: readonly Change[], edit: Readonly<Record<string, string>> = {}) {
  const f = fixture(project)
  for (const [path, text] of Object.entries(edit)) f.write(path, text)
  return testReach(f.ws, referenceGraph(f.ws), tests, changes)
}

test('a change runs the tests that load it and says why the rest are skipped', () => {
  const torch = reach([{ path: 'items/torch.gd', status: 'M' }])
  expect(torch).toEqual({
    tests: ['tests/run_test.gd'],
    reason: 'the other 1 load none of items/torch.gd',
  })
  expect(reachNote(torch, 2)).toBe('ran 1 of 2 tests: the other 1 load none of items/torch.gd')
  // A test changed runs itself; a page of docs or a script no test loads runs none.
  expect(reach([{ path: 'tests/clock_test.gd', status: 'M' }]).tests).toEqual([
    'tests/clock_test.gd',
  ])
  const none = reach([
    { path: 'levels/unused.gd', status: 'A' },
    { path: 'docs/page.md', status: 'M' },
  ])
  expect(none.tests).toEqual([])
  expect(none.unreached).toEqual(['levels/unused.gd'])
  expect(reachNote(none, 2)).toMatch(/^ran 0 of 2 tests: .*; no test loads levels\/unused\.gd$/u)
})

test('every test runs when the reach cannot be settled from the files', () => {
  const cases: [Change, RegExp][] = [
    [{ path: 'tools/test_batch.gd', status: 'M' }, /toolkit/u],
    [{ path: 'project.godot', status: 'M' }, /project file/u],
    [{ path: 'items/old.gd', status: 'D' }, /deleted/u],
    [{ path: 'items/torch.gd', status: 'T' }, /git status T/u],
    [{ path: 'items/torch.gd.uid', status: 'M' }, /new uid/u],
    [{ path: 'game/names.gd', status: 'M' }, /autoloads/u],
  ]
  for (const [change, why] of cases) {
    const result = reach([change])
    expect(result.tests).toBeUndefined()
    expect(result.reason).toMatch(why)
  }
  const renamed = reach([{ path: 'items/clock.gd', status: 'M' }], {
    'items/clock.gd': 'class_name Timer\nextends Node\n',
  })
  expect(renamed).toEqual({ reason: 'items/clock.gd changes its class_name' })
  expect(reachNote(renamed, 2)).toBe('ran all 2 tests: items/clock.gd changes its class_name')
  // A deleted page of docs leaves the reach as it was.
  expect(reach([{ path: 'docs/old.md', status: 'D' }]).tests).toEqual([])
})

test("the staged change, the checkout's change and a merge narrow the tests", () => {
  const f = fixture(project)
  f.write('items/torch.gd', 'class_name Torch\nextends Node3D\n')
  git(f.ws.root, ['add', 'items/torch.gd'])
  f.write('items/clock.gd', 'class_name Clock\nextends Node3D\n')
  expect(changeSelection(f.ws, true)(tests).tests).toEqual(['tests/run_test.gd'])
  expect(changeSelection(f.ws, false)(tests).tests).toEqual(tests)
  f.write('levels/new.gd', 'extends Node\n')
  expect(changeSelection(f.ws, false)(tests).unreached).toEqual(['levels/new.gd'])
  writeFileSync(join(f.ws.root, '.git/MERGE_HEAD'), `${git(f.ws.root, ['rev-parse', 'HEAD'])}\n`)
  expect(changeSelection(f.ws, true)(tests)).toEqual({ reason: 'a merge is being committed' })
})

test('no test reached starts no Godot', async () => {
  const f = fixture(project)
  const ctx = { ws: f.ws, signal: new AbortController().signal, env: {} }
  expect(await runTests(ctx, [], () => ({ tests: [], reason: 'none load it' }))).toEqual({
    passed: 0,
    note: 'ran 0 of 2 tests: none load it',
  })
})
