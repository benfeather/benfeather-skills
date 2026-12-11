import { ToolError } from '@benfeather-skills/engine-runtime'
import { expect, it } from 'vitest'

import { parseArguments } from '../../src/core/command.ts'
import { operations } from '../../src/core/operations.ts'
import { loadOperations } from '../../src/registry.ts'
import { defined } from '../support/fixtures.ts'

await loadOperations()

const sheet = defined(operations.get('image sheet'))

it('an image given as PATH=LABEL reaches image sheet whole, label and all', () => {
  expect(parseArguments(sheet, ['a.png=Dusk: late', 'b.png=x=y'])).toEqual({
    images: ['a.png=Dusk: late', 'b.png=x=y'],
  })
})

it("every positional word of image sheet is an image, so a glob can't name its output", () => {
  expect(parseArguments(sheet, ['.tmp/shots/a.png', '.tmp/shots/b.png'])).toEqual({
    images: ['.tmp/shots/a.png', '.tmp/shots/b.png'],
  })
})

it('an operation that reads nothing after -- names the words it was given there', () => {
  expect(() => parseArguments(sheet, ['a.png=Dusk', '--', 'b.png=Dawn'])).toThrow(
    /image sheet .* --.*: b\.png=Dawn\./u,
  )
})

it('image sheet takes --out, as scenario run and scene shot do, and --output suggests it', () => {
  expect(parseArguments(sheet, ['--out', 'sheet.png', 'a.png'])).toEqual({
    out: 'sheet.png',
    images: ['a.png'],
  })
  expect(() => parseArguments(sheet, ['--output', 'sheet.png', 'a.png'])).toThrow(
    /Unknown option '--output' for image sheet: did you mean --out\?/u,
  )
})

it('an unknown option is refused by name before the operation reads anything', () => {
  const refusal = (() => {
    try {
      return parseArguments(sheet, ['--outt', 'sheet.png', 'a.png'])
    } catch (error) {
      return error
    }
  })()
  expect(refusal).toBeInstanceOf(ToolError)
  expect(refusal).toMatchObject({ code: 'INVALID_ARGUMENT' })
  expect(String(refusal)).toContain('--outt')
})

it('--forward is refused, saying to give the arguments after --; after -- they reach forward', () => {
  const start = defined(operations.get('job start'))
  const refusal = /--forward.*after --/u
  expect(() =>
    parseArguments(start, ['animation sweep', '--forward=idle --legs moves --out DIR']),
  ).toThrow(refusal)
  const run = defined(operations.get('scenario run'))
  expect(() => parseArguments(run, ['smoke', '--forward', '--seed'])).toThrow(refusal)
  expect(parseArguments(start, ['animation sweep', '--', 'idle', '--legs', 'moves'])).toEqual({
    operation: 'animation sweep',
    forward: ['idle', '--legs', 'moves'],
  })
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

it('a string flag followed by an unknown flag refuses that flag, naming the --flag=-value form', () => {
  expect(() => parseArguments(sheet, ['--out', '--outt', 'a.png'])).toThrow(
    /Unknown option '--outt'.*--out=--outt/u,
  )
  expect(parseArguments(sheet, ['--out=-sheet.png', 'a.png'])).toEqual({
    out: '-sheet.png',
    images: ['a.png'],
  })
})
