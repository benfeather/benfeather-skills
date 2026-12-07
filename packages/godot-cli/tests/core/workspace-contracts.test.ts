import { symlinkSync } from 'node:fs'
import { join } from 'node:path'

import { cleanEnv, git } from '@benfeather-skills/engine-runtime'
import { expect, it } from 'vitest'

import { selectFiles } from '../../src/checks/checks.ts'
import { localPath } from '../../src/core/context.ts'
import { useFixtures } from '../support/fixtures.ts'

const setup = useFixtures()

it('files cannot escape lexically or through symlinks', () => {
  const f = setup()
  expect(() => localPath(f.ws, '../elsewhere')).toThrow('outside')
  symlinkSync('/tmp', join(f.ws.root, 'escape'))
  expect(() => localPath(f.ws, 'escape/new-file')).toThrow('symlink')
})
it('deleted paths are omitted from changed-file work', () => {
  const f = setup({ 'gone.gd': 'extends Node\n' })
  git(f.ws.root, ['rm', '-q', 'gone.gd'])
  expect(selectFiles(f.ws, { changed: true })).toEqual([])
})
it('Git hook variables are removed from subprocess environments', () => {
  expect(
    cleanEnv({ GIT_INDEX_FILE: '/wrong', GIT_DIR: '/wrong', FIXTURE_KEEP: 'yes' })['GIT_DIR'],
  ).toBeUndefined()
  expect(cleanEnv({ FIXTURE_KEEP: 'yes' })['FIXTURE_KEEP']).toBe('yes')
})
