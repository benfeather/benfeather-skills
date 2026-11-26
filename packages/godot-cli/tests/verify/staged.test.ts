import { git } from 'dev-runtime'
import { afterEach, expect, it } from 'vitest'

import {
  checkedFiles,
  skipsEngine,
  stagedPaths,
  stagedSkipsEngine,
  skipsToolkit,
} from '../../src/verify/staged.ts'
import { fixture } from '../support/fixtures.ts'

const fixtures: ReturnType<typeof fixture>[] = []
afterEach(() => {
  for (const f of fixtures.splice(0)) f.close()
})

function staged(paths: Readonly<Record<string, string>>): boolean {
  const f = fixture({ 'tools/.gdignore': '', 'docs/.gdignore': '', 'tests/.gdignore': '' })
  fixtures.push(f)
  for (const [path, text] of Object.entries(paths)) f.write(path, text)
  if (Object.keys(paths).length > 0) git(f.ws.root, ['add', ...Object.keys(paths)])
  return stagedSkipsEngine(f.ws)
}

it('a commit of only toolkit, docs and repository files skips the Godot steps', () => {
  expect(staged({ 'tools/a.ts': '1', 'docs/a.md': '#', 'package.json': '{}' })).toBe(true)
})

it('a commit of only hidden directories, as the issue tracker, skips the Godot steps', () => {
  expect(staged({ '.scratch/map/map.md': '#', '.claude/a.md': '#' })).toBe(true)
})

it('a commit touching what Godot reads runs them', () => {
  expect(staged({ 'tools/a.ts': '1', 'game/main.gd': 'extends Node' })).toBe(false)
  expect(staged({ 'tests/a_test.gd': 'extends Node' })).toBe(false)
  expect(staged({ 'project.godot': '' })).toBe(false)
  expect(staged({ 'godot-dev.json': '{}' })).toBe(false)
})

it('nothing staged runs them', () => {
  expect(staged({})).toBe(false)
})

it('the gate skips Godot when told to, or when staged and the staged change leaves it alone', () => {
  const f = fixture({ 'tools/.gdignore': '' })
  fixtures.push(f)
  expect(skipsEngine(f.ws, { noGodot: true, staged: false })).toBe(true)
  expect(skipsEngine(f.ws, { noGodot: false, staged: false })).toBe(false)
  expect(skipsEngine(f.ws, { noGodot: false, staged: true })).toBe(false)
  f.write('tools/a.ts', '1')
  git(f.ws.root, ['add', 'tools/a.ts'])
  expect(skipsEngine(f.ws, { noGodot: false, staged: true })).toBe(true)
})

function stagedFixture(paths: Readonly<Record<string, string>>): ReturnType<typeof fixture> {
  const f = fixture({ 'tools/.gdignore': '' })
  fixtures.push(f)
  for (const [path, text] of Object.entries(paths)) f.write(path, text)
  if (Object.keys(paths).length > 0) git(f.ws.root, ['add', ...Object.keys(paths)])
  return f
}

it("a commit leaving the project's TypeScript and its configs alone skips the tool checks", () => {
  const staged = { staged: true, files: [] }
  const typescript = JSON.stringify({
    version: 1,
    devShell: 'none',
    typescript: { project: 'tsconfig.json', sources: ['tools'] },
  })
  expect(
    skipsToolkit(stagedFixture({ 'godot-dev.json': typescript, 'tools/a.ts': '1' }).ws, staged),
  ).toBe(false)
  expect(skipsToolkit(stagedFixture({ '.scratch/m/map.md': '#' }).ws, staged)).toBe(true)
  expect(skipsToolkit(stagedFixture({ 'game/main.gd': 'extends Node' }).ws, staged)).toBe(true)
  expect(skipsToolkit(stagedFixture({ 'tools/a.ts': '1' }).ws, staged)).toBe(true)
  expect(skipsToolkit(stagedFixture({ 'package.json': '{}' }).ws, staged)).toBe(false)
  expect(skipsToolkit(stagedFixture({ '.oxlintrc.json': '{}' }).ws, staged)).toBe(false)
  expect(skipsToolkit(stagedFixture({}).ws, staged)).toBe(false)
})

it('the kept staged paths leave out deletions', () => {
  const f = stagedFixture({ 'a.md': '#', 'b.md': '#' })
  git(f.ws.root, ['commit', '-qm', 'two'])
  f.write('a.md', '# changed')
  git(f.ws.root, ['add', 'a.md'])
  git(f.ws.root, ['rm', '-q', 'b.md'])
  expect(stagedPaths(f.ws).toSorted()).toEqual(['a.md', 'b.md'])
  expect(stagedPaths(f.ws, true)).toEqual(['a.md'])
})

it('the commit hook checks only the staged files still present; otherwise the selection', () => {
  const f = stagedFixture({ 'a.md': '#', 'b.md': '#' })
  git(f.ws.root, ['commit', '-qm', 'two'])
  f.write('a.md', '# changed')
  f.write('c.md', '#')
  git(f.ws.root, ['add', 'a.md'])
  git(f.ws.root, ['rm', '-q', 'b.md'])
  expect(checkedFiles(f.ws, { files: [], changed: false, staged: true })).toEqual(['a.md'])
  expect(checkedFiles(f.ws, { files: [], changed: true, staged: false })).toContain('c.md')
  expect(checkedFiles(f.ws, { files: ['c.md'], changed: false, staged: true })).toEqual(['c.md'])
})

it('a rename staged through git mv out of what Godot reads runs the Godot steps, and keeps its new path', () => {
  const f = stagedFixture({ 'game/main.gd': 'extends Node' })
  git(f.ws.root, ['commit', '-qm', 'main'])
  git(f.ws.root, ['mv', 'game/main.gd', 'tools/main.gd'])
  expect(stagedSkipsEngine(f.ws)).toBe(false)
  expect(stagedPaths(f.ws, true)).toEqual(['tools/main.gd'])
  expect(stagedPaths(f.ws).toSorted()).toEqual(['game/main.gd', 'tools/main.gd'])
})

it("a commit of files Godot doesn't load, in a folder it reads, skips the Godot steps", () => {
  expect(staged({ 'game/notes.md': '#' })).toBe(true)
})

it('a .gdignore staged into a folder holding files Godot imported runs them', () => {
  const f = stagedFixture({ 'art/a.png': 'png', 'art/a.png.import': '[remap]\n' })
  git(f.ws.root, ['commit', '-qm', 'art'])
  f.write('art/.gdignore', '')
  git(f.ws.root, ['add', 'art/.gdignore'])
  expect(stagedSkipsEngine(f.ws)).toBe(false)
})

it('a merge being committed that brings only docs skips the Godot steps', () => {
  const f = stagedFixture({ 'game/main.gd': 'extends Node', 'docs/.gdignore': '' })
  const commit = (message: string) => git(f.ws.root, ['commit', '-qam', message])
  commit('base')
  git(f.ws.root, ['switch', '-qc', 'b'])
  f.write('docs/a.md', '#')
  git(f.ws.root, ['add', 'docs/a.md'])
  commit('docs')
  git(f.ws.root, ['switch', '-q', '-'])
  f.write('tools/a.ts', '1')
  git(f.ws.root, ['add', 'tools/a.ts'])
  commit('tools')
  git(f.ws.root, ['merge', '-q', '--no-ff', '--no-commit', 'b'])
  expect(stagedSkipsEngine(f.ws)).toBe(true)
})
