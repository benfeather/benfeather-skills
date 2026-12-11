// An untracked file deleted between git listing it and the listing's stat is left out, rather than
// failing the change set: a build or an editor may remove its scratch files at any moment.
import { repo } from '@benfeather-skills/engine-runtime/testing'
import { expect, it, vi } from 'vitest'

import { untrackedChanges } from '../../src/change/change-git.ts'

vi.mock(import('node:fs'), async (original) => {
  const actual = await original()
  const lstatSync = new Proxy(actual.lstatSync, {
    apply: (target, self, args: unknown[]): unknown =>
      String(args[0]).endsWith('vanishing.txt') ? undefined : Reflect.apply(target, self, args),
  })
  return { ...actual, lstatSync }
})

it('an untracked file gone by the time it is read is left out', () => {
  const r = repo()
  r.write('vanishing.txt', 'brief\n')
  r.write('staying.txt', 'here\n')
  expect(untrackedChanges(r.ws).map((change) => change.path)).toEqual(['staying.txt'])
})
