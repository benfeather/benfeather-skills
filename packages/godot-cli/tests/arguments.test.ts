import '../src/operations/index.ts'
import { expect, it } from 'vitest'

import { parseArguments } from '../src/core/command.ts'
import { operations } from '../src/core/operations.ts'
import { defined } from './fixtures.ts'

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
