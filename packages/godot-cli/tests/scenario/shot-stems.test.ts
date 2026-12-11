// The folders a batch's shots go in under --out: one a scenario, named apart however they clash.
import { expect, it } from 'vitest'

import { shotFolderStems } from '../../src/scenario/shot-folder.ts'

it('scenarios whose names make the same folder are told apart by a count, from 2', () => {
  const names = ['a/walk.gd', 'b/walk.gd', 'c/walk.gd', 'walk-fast']
  expect([...shotFolderStems({ out: '.tmp/shots', repeat: 1 }, names).values()]).toEqual([
    'walk_gd',
    'walk_gd_2',
    'walk_gd_3',
    'walk-fast',
  ])
})
