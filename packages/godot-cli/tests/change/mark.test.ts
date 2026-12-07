// Marks of a checkout, and the change between two of them, on real repositories.
import { chmodSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { folderOf, plainFolder, refusal, repo } from '@benfeather-skills/engine-runtime/testing'
import { expect, it } from 'vitest'

import { changeSet, type ChangeSet } from '../../src/change/change-set.ts'
import { mark, readMark, type Mark } from '../../src/change/mark.ts'

const paths = (set: ChangeSet) => set.paths.map((change) => change.path)

/** The change between two marks taken from a stored, serialised form, as a job record keeps them. */
const between = (ws: Parameters<typeof mark>[0], from: Mark, to: Mark) =>
  changeSet(ws, {
    kind: 'between',
    from: readMark(JSON.parse(JSON.stringify(from))),
    to: readMark(JSON.parse(JSON.stringify(to))),
  })

it('two marks name the paths added, modified, deleted and moved between them, and nothing else', () => {
  const r = repo({ 'game/a.gd': 'a\n', 'game/b.gd': 'b\n', 'game/c.gd': 'c\n', 'game/d.gd': 'd\n' })
  r.write('game/a.gd', 'a2\n')
  const before = mark(r.ws)
  r.write('game/new.gd', 'new\n')
  r.write('game/b.gd', 'b2\n')
  r.git(['rm', '-q', 'game/c.gd'])
  r.git(['mv', 'game/d.gd', 'game/e.gd'])
  const set = between(r.ws, before, mark(r.ws))
  expect(set.paths.map((change) => `${change.difference} ${change.path}`)).toEqual([
    'modified game/b.gd',
    'deleted game/c.gd',
    'deleted game/d.gd',
    'added game/e.gd',
    'added game/new.gd',
  ])
})

it('a commit between two marks names what it changed, with the paths still uncommitted', () => {
  const r = repo({ 'game/a.gd': 'a\n', 'game/b.gd': 'b\n' })
  r.write('game/a.gd', 'a2\n')
  const before = mark(r.ws)
  r.write('game/b.gd', 'b2\n')
  r.commit('Later')
  r.write('game/c.gd', 'c\n')
  expect(paths(between(r.ws, before, mark(r.ws)))).toEqual(['game/a.gd', 'game/b.gd', 'game/c.gd'])
})

it('equal marks give an empty set that says so', () => {
  const r = repo()
  r.write('README.md', 'dirty\n')
  const set = between(r.ws, mark(r.ws), mark(r.ws))
  expect(set.paths).toEqual([])
  expect(set.emptyReason).toMatch(/;/u)
})

it("a file's mode is a change of its own, down to the owner execute bit git reads", () => {
  const r = repo({ 'tools/run.sh': 'echo a\n' })
  chmodSync(join(r.ws.root, 'tools/run.sh'), 0o755)
  r.write('tools/run.sh', 'echo b\n')
  const before = mark(r.ws)
  chmodSync(join(r.ws.root, 'tools/run.sh'), 0o655)
  expect(paths(between(r.ws, before, mark(r.ws)))).toEqual(['tools/run.sh'])
})

it('an untracked link into an ignored folder is listed when its target is edited (#272)', () => {
  const r = repo({ '.gitignore': 'vendor/\n' })
  r.write('vendor/target.gd', 'extends Node\n')
  symlinkSync('vendor/target.gd', join(r.ws.root, 'game-link.gd'))
  r.write('docs/a.md', '# A\n')
  const before = mark(r.ws)
  writeFileSync(join(r.ws.root, 'vendor/target.gd'), 'extends Node2D\n')
  const set = between(r.ws, before, mark(r.ws))
  expect(set.paths).toEqual([
    { path: 'game-link.gd', difference: 'modified', entry: { before: 'link', after: 'link' } },
  ])
})

it('a tracked link is listed when its target outside git changes too', () => {
  const r = repo({ '.gitignore': 'vendor/\n' })
  r.write('vendor/lib/x.gd', 'x\n')
  symlinkSync('vendor/lib', join(r.ws.root, 'lib'))
  r.commit('Link')
  const before = mark(r.ws)
  r.write('vendor/lib/y.gd', 'y\n')
  expect(paths(between(r.ws, before, mark(r.ws)))).toEqual(['lib'])
})

it('a dangling or looping link is marked by its target string alone', () => {
  const r = repo()
  symlinkSync('loop-b', join(r.ws.root, 'loop-a'))
  symlinkSync('loop-a', join(r.ws.root, 'loop-b'))
  symlinkSync('missing.gd', join(r.ws.root, 'dangling.gd'))
  expect(paths(between(r.ws, mark(r.ws), mark(r.ws)))).toEqual([])
})

it('a folder with no git is marked by every file in it', () => {
  const ws = plainFolder()
  writeFileSync(join(ws.root, 'a.gd'), 'a\n')
  const before = mark(ws)
  writeFileSync(join(ws.root, 'b.gd'), 'b\n')
  const set = between(ws, before, mark(ws))
  expect(paths(set)).toEqual(['b.gd'])
  expect(set.heldBefore('a.gd')).toBe(true)
  expect(set.heldBefore('b.gd')).toBe(false)
})

it('a mark from before per-path digests is refused with its fix', () => {
  const old = { head: null, dirty: true, contentHash: 'x', changedFiles: [], fileDigests: {} }
  const error = refusal(() => readMark(old))
  expect(error.code).toBe('MARK_UNREADABLE')
  expect(error.message).toMatch(/; take a new mark/u)
})

it('a mark whose commit this repository lacks is refused with its fix', () => {
  const r = repo()
  const foreign: Mark = { ...mark(r.ws), head: 'f'.repeat(40) }
  const error = refusal(() => between(r.ws, foreign, mark(r.ws)))
  expect(error.code).toBe('MARK_INCOMPARABLE')
  expect(error.message).toMatch(/; take a new mark/u)
})

it('a mark beside a commit is refused with its fix, as a commit keeps no digest of its links', () => {
  const r = repo({ 'a.gd': 'a\n' })
  symlinkSync('a.gd', join(r.ws.root, 'link.gd'))
  const head = r.commit('Link')
  for (const source of [
    { from: head, to: mark(r.ws) },
    { from: mark(r.ws), to: 'HEAD' },
  ]) {
    const error = refusal(() => changeSet(r.ws, { kind: 'between', ...source }))
    expect(error.code).toBe('INVALID_ARGUMENT')
    expect(error.message).toMatch(/; compare two marks/u)
  }
})

it("an unpopulated submodule's gitlink moving in the index changes its mark", () => {
  const r = repo()
  const first = r.git(['rev-parse', 'HEAD'])
  r.write('b.txt', 'b\n')
  const second = r.commit('Second')
  r.git(['update-index', '--add', '--cacheinfo', `160000,${first},lib`])
  r.git(['commit', '-qm', 'Lib'])
  const before = mark(r.ws)
  r.git(['update-index', '--cacheinfo', `160000,${second},lib`])
  expect(paths(between(r.ws, before, mark(r.ws)))).toEqual(['lib'])
})

it('marks of a workspace in a subfolder of its repository name its paths from its own folder', () => {
  const r = repo({ 'game/a.gd': 'a\n', 'tools/notes.md': 'n\n' })
  const ws = folderOf(r, 'game')
  r.write('game/a.gd', 'b\n')
  const before = mark(ws)
  expect(before.head).toBe(r.git(['rev-parse', 'HEAD']))
  r.write('game/a.gd', 'c\n')
  r.write('game/new.gd', 'new\n')
  r.write('tools/notes.md', 'm\n')
  const set = between(ws, before, mark(ws))
  expect(paths(set)).toEqual(['a.gd', 'new.gd'])
  expect(set.heldBefore('a.gd')).toBe(true)
  r.commit('Edit')
  expect(paths(between(ws, before, mark(ws)))).toEqual(['a.gd', 'new.gd'])
})
