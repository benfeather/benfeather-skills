import { expect, it } from 'vitest'

import { importedIn, loadableIn, type Holds } from '../../src/change/place.ts'

/**
 * A tree of the given paths, as a commit or a change set's before side holds it.
 * @returns A tree of the given paths, as a commit or a change set's before side holds it.
 */
const tree =
  (...paths: readonly string[]): Holds =>
  (path) =>
    paths.includes(path)

const game = tree(
  'project.godot',
  'art/hull.png',
  'art/hull.png.import',
  'art/.drafts/hull.png',
  'docs/.gdignore',
  'docs/deep/concept.gd',
  'game/run.gd',
  'README.md',
)

it('Godot imports no path in a hidden folder or under a .gdignore, at any depth', () => {
  const imported = (path: string) => importedIn(game, path, new Map())
  expect(imported('art/hull.png')).toBe(true)
  expect(imported('game/run.gd')).toBe(true)
  expect(imported('art/.drafts/hull.png')).toBe(false)
  expect(imported('docs/deep/concept.gd')).toBe(false)
})

it('a run loads tests, imported files and native resources where Godot imports, nothing else', () => {
  const loads = (path: string) => loadableIn(game, path, new Map())
  expect(
    ['tests/run_test.gd', 'art/hull.png', 'game/run.gd', 'project.godot'].map((path) =>
      loads(path),
    ),
  ).toEqual([true, true, true, true])
  expect(
    ['README.md', 'art/.drafts/hull.png', 'docs/deep/concept.gd'].map((path) => loads(path)),
  ).toEqual([false, false, false])
})

it('the rule reads the tree it is given, so a .gdignore only another tree holds hides nothing', () => {
  const before = tree('docs/deep/concept.gd')
  expect(loadableIn(before, 'docs/deep/concept.gd', new Map())).toBe(true)
  expect(loadableIn(game, 'docs/deep/concept.gd', new Map())).toBe(false)
})
