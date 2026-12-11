// The staged tree's index rewritten with its files' stat data, in each layout Git writes.
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { git } from '@benfeather-skills/engine-runtime'
import { expect, it } from 'vitest'

import { restatIndex } from '../../src/verify/restat-index.ts'

/**
 * A repository holding `a.txt`, staged, made with `init`'s extra options.
 *
 * @param options - git init's options.
 * @returns Its root.
 */
function repository(...options: readonly string[]): string {
  const root = mkdtempSync(join(tmpdir(), 'restat-'))
  git(root, ['init', '-q', ...options])
  writeFileSync(join(root, 'a.txt'), 'a\n')
  git(root, ['add', 'a.txt'])
  return root
}

/**
 * Whether git reads the index, finding the staged files unchanged.
 *
 * @param root - The repository.
 * @returns Git's list of changed files, empty when none.
 */
const changed = (root: string): string => git(root, ['diff', '--name-only'])

it('rewrites a SHA-256 index, and one with an intent-to-add entry', () => {
  const root = repository('--object-format=sha256')
  writeFileSync(join(root, 'b.txt'), 'b\n')
  git(root, ['add', '-N', 'b.txt'])
  restatIndex(root)
  expect(git(root, ['ls-files', '--stage'])).toContain('a.txt')
  expect(changed(root)).toBe('b.txt')
})

it('rewrites an entry whose name is too long for its flags', () => {
  const root = repository()
  const blob = git(root, ['hash-object', '-w', 'a.txt'])
  const long = `${'d'.repeat(200)}/`.repeat(21) + 'link'
  git(root, ['update-index', '--add', '--cacheinfo', `120000,${blob},${long}`])
  restatIndex(root)
  expect(git(root, ['ls-files'])).toContain(long)
})

it('keeps an index that skips its checksum without one', () => {
  const root = repository()
  git(root, ['config', 'index.skipHash', 'true'])
  writeFileSync(join(root, 'a.txt'), 'a again\n')
  git(root, ['add', 'a.txt'])
  restatIndex(root)
  expect(changed(root)).toBe('')
})

it('refuses an index in a layout it cannot read', () => {
  const root = repository()
  git(root, ['update-index', '--index-version', '4'])
  expect(() => {
    restatIndex(root)
  }).toThrow(/a layout the gate can't read \(version 4\)/u)
})
