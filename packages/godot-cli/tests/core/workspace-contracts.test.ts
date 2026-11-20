import '../../src/registry.ts'
import { appendFileSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { changedFiles, cleanEnv, git, provenance } from 'dev-runtime'
import { expect, it } from 'vitest'

import { localPath } from '../../src/core/context.ts'
import { execute } from '../../src/core/operations.ts'
import { useFixtures, defined } from '../support/fixtures.ts'

const setup = useFixtures()

it('files cannot escape lexically or through symlinks', () => {
  const f = setup()
  expect(() => localPath(f.ws, '../elsewhere')).toThrow('outside')
  symlinkSync('/tmp', join(f.ws.root, 'escape'))
  expect(() => localPath(f.ws, 'escape/new-file')).toThrow('symlink')
})
it('wait reads an absolute path outside the checkout, but a relative one stays inside', async () => {
  const f = setup()
  const outside = mkdtempSync(join(tmpdir(), 'wait-outside-'))
  try {
    const log = join(outside, 'task.output')
    writeFileSync(log, 'starting\n')
    setTimeout(() => {
      appendFileSync(log, 'Task: done\n')
    }, 200)
    const found = await execute('wait', { file: log, pattern: '^Task: ', timeout: 10 }, f.ws.root)
    expect(found.ok).toBe(true)
    expect(found.data).toEqual({ line: 'Task: done' })
    const relative = await execute(
      'wait',
      { file: '../elsewhere.log', pattern: 'x', timeout: 1 },
      f.ws.root,
    )
    expect(defined(relative.error).code).toBe('PATH_OUTSIDE_WORKSPACE')
  } finally {
    rmSync(outside, { recursive: true, force: true })
  }
})
it('deleted paths are omitted from changed-file work', () => {
  const f = setup({ 'gone.gd': 'extends Node\n' })
  git(f.ws.root, ['rm', 'gone.gd'])
  expect(changedFiles(f.ws)).toEqual([])
})
it('dirty content changes evidence even when HEAD stays the same', () => {
  const f = setup({ 'note.md': 'before\n' })
  const before = provenance(f.ws) as { head: string; contentHash: string }
  f.write('note.md', 'after\n')
  const after = provenance(f.ws) as { head: string; contentHash: string; dirty: boolean }
  expect(after.head).toBe(before.head)
  expect(after.contentHash).not.toBe(before.contentHash)
  expect(after.dirty).toBe(true)
})
it('Git hook variables are removed from subprocess environments', () => {
  expect(
    cleanEnv({ GIT_INDEX_FILE: '/wrong', GIT_DIR: '/wrong', FIXTURE_KEEP: 'yes' })['GIT_DIR'],
  ).toBeUndefined()
  expect(cleanEnv({ FIXTURE_KEEP: 'yes' })['FIXTURE_KEEP']).toBe('yes')
})

it('private execution files never enter source provenance even without a root gitignore', () => {
  const f = setup()
  f.write('.gitignore', '')
  git(f.ws.root, ['add', '.gitignore'])
  git(f.ws.root, ['-c', 'core.hooksPath=/dev/null', 'commit', '-qm', 'No ignore policy'])
  const before = provenance(f.ws)
  f.write('.tmp/godot-dev/logs/job.log', 'private output')
  expect(changedFiles(f.ws)).toEqual([])
  expect(provenance(f.ws)).toEqual(before)
})
