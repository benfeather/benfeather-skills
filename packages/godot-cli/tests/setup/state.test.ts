// Whether a project keeps files in Git LFS: git decides it from every attribute file that reaches
// the project's files, so a rule above, at or below the project's root counts the same.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { git } from 'dev-runtime'
import { expect, it } from 'vitest'

import { workspace } from '../../src/core/context.ts'
import { lfsPointers, requireSetup, usesLfs } from '../../src/setup/state.ts'
import { useFixtures } from '../support/fixtures.ts'

const fixture = useFixtures()

const pointer = 'version https://git-lfs.github.com/spec/v1\noid sha256:4d7a\nsize 15491\n'
const rule = '*.png filter=lfs diff=lfs merge=lfs -text\n'

/** A project at games/game of a repository holding `files`, from the repository's root. */
function nestedProject(files: Readonly<Record<string, string>>) {
  const repo = fixture({ 'games/game/project.godot': 'config_version=5\n', ...files })
  return { repo, ws: workspace(join(repo.ws.root, 'games/game')) }
}

it.each([
  ["the repository's root", '.gitattributes'],
  ['a folder between the root and the project', 'games/.gitattributes'],
  ["the project's root", 'games/game/.gitattributes'],
  ['a folder inside the project', 'games/game/art/.gitattributes'],
])('an LFS rule in %s reaches the pointers of a project below the root', (_where, attributes) => {
  const { ws } = nestedProject({ [attributes]: rule, 'games/game/art/a.png': pointer })
  expect(usesLfs(ws)).toBe(true)
  expect(lfsPointers(ws)).toEqual(['art/a.png'])
  // The operations that start Godot refuse the checkout, naming the pointer.
  expect(() => {
    requireSetup(ws)
  }).toThrow('art/a.png')
})

it("an LFS rule in the repository's own attributes, outside any tracked file, reaches them too", () => {
  const { repo, ws } = nestedProject({ 'games/game/a.png': pointer })
  mkdirSync(join(repo.ws.commonDir, 'info'), { recursive: true })
  writeFileSync(join(repo.ws.commonDir, 'info/attributes'), rule)
  expect(lfsPointers(ws)).toEqual(['a.png'])
})

it('a project with an LFS rule above it, and no file the rule reaches yet, still uses LFS', () => {
  const { ws } = nestedProject({ 'games/.gitattributes': rule })
  expect(usesLfs(ws)).toBe(true)
})

it("another folder's LFS rule leaves a project out of LFS", () => {
  const { ws } = nestedProject({
    'games/other/.gitattributes': rule,
    'games/other/a.png': pointer,
    'games/game/a.png': pointer,
  })
  expect(usesLfs(ws)).toBe(false)
  expect(lfsPointers(ws)).toEqual([])
})

it('a project git ignores keeps nothing in LFS, whatever its attribute files say', () => {
  const { repo, ws } = nestedProject({ 'games/.gitattributes': rule })
  git(repo.ws.root, ['rm', '-rq', '--cached', 'games'])
  repo.write('.gitignore', '.tmp/\ngames/\n')
  expect(usesLfs(workspace(ws.root))).toBe(false)
})
