import { rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { git } from 'dev-runtime'
import { expect, it, vi } from 'vitest'

import { execute } from '../../src/core/operations.ts'
import { changeSelection, reachNote, testReach } from '../../src/game-tests/reach.ts'
import { referenceGraph } from '../../src/game-tests/reference-graph.ts'
import { runTests } from '../../src/game-tests/run-tests.ts'
import type { Change } from '../../src/game-tests/runs-all.ts'
import '../../src/registry.ts'
import { useFixtures } from '../support/fixtures.ts'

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
  return testReach(f.ws, referenceGraph(f.ws), tests, { changes })
}

it('a change runs the tests that load it and says why the rest are skipped', () => {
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

it("a submodule's new commit runs every test, as the files it changes go unnamed", () => {
  const f = fixture({
    ...project,
    'tests/rules_test.gd':
      'extends SceneTree\nconst S := preload("res://vendor/rules/solver.gd")\n',
  })
  const commit = git(f.ws.root, ['rev-parse', 'HEAD'])
  git(f.ws.root, ['update-index', '--add', '--cacheinfo', `160000,${commit},vendor/rules`])
  const result = testReach(f.ws, referenceGraph(f.ws), [...tests, 'tests/rules_test.gd'], {
    changes: [{ path: 'vendor/rules', status: 'M' }],
  })
  expect(result).toEqual({
    reason: "vendor/rules is a submodule, whose changed files the diff doesn't name",
  })
})

it('every test runs when the reach cannot be settled from the files', () => {
  const cases: [Change, RegExp][] = [
    [{ path: 'project.godot', status: 'M' }, /project file/u],
    [{ path: 'items/old.gd', status: 'D' }, /deleted/u],
    [{ path: 'items/torch.gd', status: 'T' }, /git status T/u],
    [{ path: 'items/torch.gd.uid', status: 'M' }, /new uid/u],
    [{ path: 'game/names.gd', status: 'M' }, /autoloads/u],
    // GUT runs every test, though no test loads its runner or what that loads.
    [{ path: 'addons/gut/gut_cmdln.gd', status: 'M' }, /GUT/u],
    [{ path: 'addons/gut/utils.gd', status: 'A' }, /GUT/u],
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

it('a deleted file Godot never loads reaches no test, while one it could load runs them all', () => {
  const f = fixture({
    ...project,
    'docs/concept.jpg': 'jpg',
    'concepts/.gdignore': '',
    'concepts/sketch.jpg': 'jpg',
    'scripts/build.py': 'print()\n',
    'art/wall.png': 'png',
    'art/wall.png.import': '[remap]\n',
  })
  const gone = (...paths: readonly string[]) => {
    for (const path of paths) rmSync(join(f.ws.root, path))
    return testReach(f.ws, referenceGraph(f.ws), tests, {
      changes: paths.map((path) => ({ path, status: 'D' })),
    })
  }
  // Under a .gdignore, still there or deleted with its folder, or a file Godot neither imports nor
  // loads natively.
  expect(gone('docs/concept.jpg').tests).toEqual([])
  expect(gone('concepts/.gdignore', 'concepts/sketch.jpg').tests).toEqual([])
  expect(gone('scripts/build.py').tests).toEqual([])
  // An imported file, or its sidecar, may be loaded by a path no scan sees.
  expect(gone('art/wall.png.import').reason).toMatch(/deleted/u)
  expect(gone('art/wall.png').reason).toMatch(/deleted/u)
})

it('a checkout with no uncommitted change says so, and names --since for its commits', () => {
  const f = fixture(project)
  const clean = changeSelection(f.ws, false)(tests)
  expect(clean.tests).toEqual([])
  expect(clean.reason).toMatch(/no uncommitted change.*--since/u)
  expect(changeSelection(f.ws, true)(tests).reason).not.toMatch(/--since/u)
})

it("the staged change, the checkout's change and a merge narrow the tests", () => {
  const f = fixture(project)
  f.write('items/torch.gd', 'class_name Torch\nextends Node3D\n')
  git(f.ws.root, ['add', 'items/torch.gd'])
  f.write('items/clock.gd', 'class_name Clock\nextends Node3D\n')
  expect(changeSelection(f.ws, true)(tests).tests).toEqual(['tests/run_test.gd'])
  expect(changeSelection(f.ws, false)(tests).tests).toEqual(tests)
  f.write('levels/new.gd', 'extends Node\n')
  expect(changeSelection(f.ws, false)(tests).unreached).toEqual(['levels/new.gd'])
  // The pre-merge-commit hook runs before git writes MERGE_HEAD, so it signals the merge itself.
  vi.stubEnv('GODOT_DEV_CONCLUDING_MERGE', '1')
  expect(changeSelection(f.ws, true)(tests)).toEqual({ reason: 'a merge is being committed' })
  vi.unstubAllEnvs()
  writeFileSync(join(f.ws.root, '.git/MERGE_HEAD'), `${git(f.ws.root, ['rev-parse', 'HEAD'])}\n`)
  expect(changeSelection(f.ws, true)(tests)).toEqual({ reason: 'a merge is being committed' })
})

it('no test reached starts no Godot', async () => {
  const f = fixture(project)
  const ctx = { ws: f.ws, signal: new AbortController().signal, env: {} }
  expect(await runTests(ctx, [], () => ({ tests: [], reason: 'none load it' }))).toEqual({
    passed: 0,
    note: 'ran 0 of 2 tests: none load it',
  })
})

it("--since narrows the tests to a committed branch's change, which --changed misses", async () => {
  const f = fixture(project)
  const base = git(f.ws.root, ['rev-parse', 'HEAD'])
  f.write('items/torch.gd', 'class_name Torch\nextends Node3D\n')
  git(f.ws.root, ['commit', '-qam', 'torch'])
  expect(changeSelection(f.ws, false)(tests).tests).toEqual([])
  expect(changeSelection(f.ws, false, base)(tests).tests).toEqual(['tests/run_test.gd'])
  // A class_name is judged against the base, not HEAD.
  f.write('items/torch.gd', 'class_name Lamp\nextends Node3D\n')
  git(f.ws.root, ['commit', '-qam', 'lamp'])
  expect(changeSelection(f.ws, false, base)(tests)).toEqual({
    reason: 'items/torch.gd changes its class_name',
  })
  const both = await execute('test', { names: ['run'], since: base }, f.ws.root)
  expect(both.error?.code).toBe('INVALID_ARGUMENT')
  const unknown = await execute('test', { since: 'no-such-ref' }, f.ws.root)
  expect(unknown.error?.message).toBe('no-such-ref names no commit.')
})
