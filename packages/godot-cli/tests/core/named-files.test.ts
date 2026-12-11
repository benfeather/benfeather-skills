import { expect, it } from 'vitest'

import { namedFiles } from '../../src/core/context.ts'
import { fixture } from '../support/fixtures.ts'

it('a named path stands for its file, every file under its folder, or the whole checkout', () => {
  const f = fixture({ 'main.gd': '', 'levels/one.gd': '' })
  try {
    expect(namedFiles(f.ws, 'main.gd')).toEqual(['main.gd'])
    expect(namedFiles(f.ws, 'levels')).toEqual(['levels/one.gd'])
    expect(namedFiles(f.ws, '.')).toEqual(expect.arrayContaining(['main.gd', 'levels/one.gd']))
  } finally {
    f.close()
  }
})
