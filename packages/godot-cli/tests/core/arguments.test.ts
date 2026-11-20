import '../../src/registry.ts'
import { expect, it } from 'vitest'

import { parseArguments } from '../../src/core/command.ts'
import { operations } from '../../src/core/operations.ts'
import { defined } from '../support/fixtures.ts'

const sheet = defined(operations.get('image sheet'))

it('an image given as PATH=LABEL reaches image sheet whole, label and all', () => {
  expect(parseArguments(sheet, ['sheet.png', 'a.png=Dusk: late', 'b.png=x=y'])).toEqual({
    out: 'sheet.png',
    images: ['a.png=Dusk: late', 'b.png=x=y'],
  })
})

it('an operation that reads nothing after -- names the words it was given there', () => {
  expect(() => parseArguments(sheet, ['sheet.png', 'a.png=Dusk', '--', 'b.png=Dawn'])).toThrow(
    /image sheet .* --.*: b\.png=Dawn\./u,
  )
})

it('image sheet takes --out, as scenario run and scene shot do, and --output suggests it', () => {
  expect(parseArguments(sheet, ['--out', 'sheet.png', 'a.png'])).toEqual({
    out: 'sheet.png',
    images: ['a.png'],
  })
  expect(() => parseArguments(sheet, ['--output', 'sheet.png', 'a.png'])).toThrow(
    /Unknown option '--output': did you mean --out\?/u,
  )
})

const call = defined(operations.get('mcp call'))

it('mcp call takes each --calls as inline JSON, one call or an array of them per flag', () => {
  const refresh = { name: 'editor_refresh' }
  const write = { name: 'resource_write', arguments: { file_path: 'res://a.tres' } }
  expect(
    parseArguments(call, [
      '--calls',
      JSON.stringify(refresh),
      `--calls=${JSON.stringify([write, refresh])}`,
    ]),
  ).toEqual({ calls: [refresh, write, refresh] })
})

it('a --calls value that is not JSON is named with what the flag takes', () => {
  expect(() => parseArguments(call, ['--calls', '{name:editor_refresh}'])).toThrow(
    /--calls takes JSON.*\{name:editor_refresh\}/u,
  )
})
