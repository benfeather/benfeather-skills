// Git's listings a change set is made of, on real repositories.
import { symlinkSync } from 'node:fs'
import { join } from 'node:path'

import { repo } from '@benfeather-skills/engine-runtime/testing'
import { expect, it } from 'vitest'

import { gitFailed, settled, untrackedChanges } from '../../src/change/change-git.ts'

it('a git failure with no message says git gave none', () => {
  const r = repo()
  const error = gitFailed(r.ws, ['status'], { ok: false, code: 128, out: '', err: '' })
  expect(error.message).toContain('git gave no message')
})

it('untracked files are added as files, links or, for a nested checkout, a submodule', () => {
  const r = repo({ 'kept.txt': 'kept\n' })
  r.write('new.txt', 'new\n')
  symlinkSync('kept.txt', join(r.ws.root, 'alias.txt'))
  r.write('nested/inner.txt', 'inner\n')
  Bun.spawnSync(['git', 'init', '--quiet', join(r.ws.root, 'nested')])
  expect(untrackedChanges(r.ws)).toEqual(
    expect.arrayContaining([
      { path: 'new.txt', difference: 'added', entry: { after: 'file' } },
      { path: 'alias.txt', difference: 'added', entry: { after: 'link' } },
      { path: 'nested', difference: 'added', entry: { after: 'submodule' } },
    ]),
  )
})

it('a path both deleted and added is modified, and the changes come sorted by path', () => {
  expect(
    settled([
      { path: 'b.txt', difference: 'deleted', entry: { before: 'file' } },
      { path: 'a.txt', difference: 'added', entry: { after: 'file' } },
      { path: '.tmp/scratch.txt', difference: 'added', entry: { after: 'file' } },
      { path: 'b.txt', difference: 'added', entry: { after: 'link' } },
    ]),
  ).toEqual([
    { path: 'a.txt', difference: 'added', entry: { after: 'file' } },
    { path: 'b.txt', difference: 'modified', entry: { before: 'file', after: 'link' } },
  ])
})
