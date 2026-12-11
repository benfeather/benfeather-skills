import { git } from '@benfeather-skills/engine-runtime'
import { expect, it } from 'vitest'

import { uncommittedFiles } from '../../src/core/uncommitted.ts'
import { fixture } from '../support/fixtures.ts'

it("during a merge only the files the index lacks count, as the edits are the merge's", () => {
  const f = fixture({ 'main.gd': 'extends Node\n' })
  try {
    f.write('main.gd', 'extends Node2D\n')
    f.write('added.gd', '')
    git(f.ws.root, ['add', 'main.gd', 'added.gd'])
    f.write('stray.gd', '')
    expect(uncommittedFiles(f.ws.root, true)).toEqual(['stray.gd'])
    expect(uncommittedFiles(f.ws.root).toSorted()).toEqual(['added.gd', 'main.gd', 'stray.gd'])
  } finally {
    f.close()
  }
})
