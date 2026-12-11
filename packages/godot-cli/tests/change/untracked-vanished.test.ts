// An untracked file deleted between git listing it and the listing's stat is left out, rather than
// failing the change set: a build or an editor may remove its scratch files at any moment.
import * as fs from 'node:fs'

import { repo } from '@benfeather-skills/engine-runtime/testing'
import { expect, it, vi } from 'vitest'

import { untrackedChanges } from '../../src/change/change-git.ts'

vi.mock(import('node:fs'), async (original) => {
  const actual = await original()
  const lstatSync = ((path: fs.PathLike, options?: fs.StatSyncOptions) =>
    String(path).endsWith('vanishing.txt')
      ? undefined
      : actual.lstatSync(path, options)) as typeof actual.lstatSync
  return { ...actual, lstatSync }
})

it('an untracked file gone by the time it is read is left out', () => {
  const r = repo()
  r.write('vanishing.txt', 'brief\n')
  r.write('staying.txt', 'here\n')
  expect(untrackedChanges(r.ws).map((change) => change.path)).toEqual(['staying.txt'])
})
