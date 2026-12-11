// How a command line fills fields of each shape an operation's schema can give: an object or a
// nullable number by flag or position, a positional left out, and words the operation can't place.
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { expect, it } from 'vitest'

import { parseArguments } from '../../src/core/command.ts'
import { z } from '../../src/core/operations.ts'
import { probe } from '../support/probe-operation.ts'

const shapes = probe(
  'probe',
  {
    at: z.object({ x: z.number() }).optional(),
    scale: z.number().nullable().optional(),
    name: z.string().optional(),
    either: z.union([z.null(), z.number(), z.object({})]).optional(),
    anything: z.unknown(),
  },
  ['at', 'scale'],
)

it('reads an object field as JSON and a nullable number as a number, by flag or by position', () => {
  expect(parseArguments(shapes, ['--at', '{"x":1}', '--scale', '2'])).toEqual({
    at: { x: 1 },
    scale: 2,
  })
  expect(parseArguments(shapes, ['{"x":1}', '2'])).toEqual({ at: { x: 1 }, scale: 2 })
})

it('reads a union by its first type other than null, and a field of no type as it is given', () => {
  expect(parseArguments(shapes, ['--either', '3', '--anything', '4'])).toEqual({
    either: 3,
    anything: '4',
  })
})

it('leaves a positional field out when fewer words are given than it has fields', () => {
  expect(parseArguments(shapes, ['{"x":1}'])).toEqual({ at: { x: 1 } })
})

it('refuses a word past its positional fields, and a string flag left without its value', () => {
  expect(() => parseArguments(shapes, ['{"x":1}', '2', 'extra'])).toThrow(
    /Unexpected positional arguments for probe: extra\.$/u,
  )
  expect(() => parseArguments(shapes, ['--name', '--scale', '2'])).toThrow(/--name/u)
})

it('names an empty run of words after -- when the operation reads none', () => {
  expect(() => parseArguments(shapes, ['--'])).toThrow(/went unread: \(none\)/u)
})

it('takes --input only as a file holding an object', () => {
  const folder = mkdtempSync(join(tmpdir(), 'godot-cli-input-'))
  const file = join(folder, 'input.json')
  writeFileSync(file, '[1]')
  expect(() => parseArguments(shapes, ['--input', file])).toThrow(/must contain an object/u)
  writeFileSync(file, 'null')
  expect(() => parseArguments(shapes, ['--input', file])).toThrow(/must contain an object/u)
})
