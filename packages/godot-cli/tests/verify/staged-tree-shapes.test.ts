// The staged gate's tree for a repository in an unusual shape: before its first commit, with a
// split index, or no repository at all.
import { mkdtempSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { git } from '@benfeather-skills/engine-runtime'
import { expect, it, vi } from 'vitest'

import { workspace } from '../../src/core/context.ts'
import { present } from '../../src/core/narrow.ts'
import { headBlobs } from '../../src/verify/lfs-object-check.ts'
import { useFixtures } from '../support/fixtures.ts'
import { held, seen } from '../support/staged-fixture.ts'

const fixture = useFixtures()

it("before the first commit the tree is the unborn branch's: what is staged, or nothing", async () => {
  const root = mkdtempSync(join(tmpdir(), 'staged-unborn-'))
  writeFileSync(join(root, 'project.godot'), 'config_version=5\n')
  git(root, ['init', '-q'])
  const ws = workspace(root)
  expect(await seen(ws, (tree) => held(tree, 'project.godot'))).toBeNull()
  git(root, ['add', 'project.godot'])
  expect(await seen(ws, (tree) => held(tree, 'project.godot'))).toBe('config_version=5\n')
})

it('a split index is read whole: its shared part and its own', async () => {
  const f = fixture({ 'a.md': '# A\n' })
  git(f.ws.root, ['update-index', '--split-index'])
  f.write('b.md', '# B\n')
  git(f.ws.root, ['add', 'b.md'])
  expect(await seen(f.ws, (tree) => [held(tree, 'a.md'), held(tree, 'b.md')])).toEqual([
    '# A\n',
    '# B\n',
  ])
})

it('a project outside git is judged as it stands, with no tree of its own', async () => {
  const root = mkdtempSync(join(tmpdir(), 'staged-no-git-'))
  writeFileSync(join(root, 'project.godot'), 'config_version=5\n')
  const ws = workspace(root)
  expect(await seen(ws, (tree) => tree.root)).toBe(root)
})

it('a tree of links alone has no file for Git LFS to own', async () => {
  const root = mkdtempSync(join(tmpdir(), 'staged-links-'))
  writeFileSync(join(root, 'project.godot'), 'config_version=5\n')
  symlinkSync('project.godot', join(root, 'link'))
  git(root, ['init', '-q'])
  git(root, ['add', 'link'])
  expect(await seen(workspace(root), (tree) => held(tree, 'link'))).toBe('-> project.godot')
})

it('without git-lfs on PATH the tree is checked out with no LFS store', async () => {
  const f = fixture({ 'a.md': '# A\n' })
  const bin = mkdtempSync(join(tmpdir(), 'staged-bin-'))
  symlinkSync(present(Bun.which('git'), 'git'), join(bin, 'git'))
  vi.stubEnv('PATH', bin)
  try {
    expect(await seen(f.ws, (tree) => held(tree, 'a.md'))).toBe('# A\n')
  } finally {
    vi.unstubAllEnvs()
  }
})

it('before the first commit HEAD names no blob', () => {
  const root = mkdtempSync(join(tmpdir(), 'staged-head-'))
  git(root, ['init', '-q'])
  expect(headBlobs(root).size).toBe(0)
})
