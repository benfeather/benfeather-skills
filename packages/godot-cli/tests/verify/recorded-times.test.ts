import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { expect, it } from 'vitest'

import { recordedTimes } from '../../src/verify/recorded-times.ts'
import { useFixtures } from '../support/fixtures.ts'

const fixture = useFixtures()

it("the file index's records read as each file's time and its .import file's", () => {
  const f = fixture()
  const index = join(f.ws.root, '.godot/editor/filesystem_cache10')
  mkdirSync(dirname(index), { recursive: true })
  writeFileSync(
    index,
    'hash\n::res://::5\nmain.gd::GDScript::0::11::0::1::::<>::\n::res://art/::6\nt.png::CompressedTexture2D::9::12::13::1::::<><><>0<>0<>ab<>res://x::\n',
  )
  expect(Object.fromEntries(recordedTimes(f.ws.root))).toEqual({
    'main.gd': 11,
    'main.gd.import': 0,
    'art/t.png': 12,
    'art/t.png.import': 13,
  })
})
