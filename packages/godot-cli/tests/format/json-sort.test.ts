// format's JSON step: keys sorted at every depth, arrays kept in order, and the files it leaves alone.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { afterEach, expect, it } from 'vitest'
import { z } from 'zod'

import { jsonSort } from '../../src/format/format.ts'
import { fixture } from '../support/fixtures.ts'

const fixtures: ReturnType<typeof fixture>[] = []
afterEach(() => {
  for (const f of fixtures.splice(0)) f.close()
})
function setup(files: Readonly<Record<string, string>> = {}) {
  const f = fixture(files)
  fixtures.push(f)
  return f
}

it('JSON sorting recurses without reordering arrays and has a read-only check', () => {
  const f = setup({ 'data.json': '{"z":{"b":1,"a":2},"a":[{"z":1,"b":2},3,1]}\n' })
  expect(jsonSort(f.ws, ['data.json'], true)).toHaveLength(1)
  expect(readFileSync(join(f.ws.root, 'data.json'), 'utf8')).toContain('"z":{"b"')
  expect(jsonSort(f.ws, ['data.json'], false)).toEqual([])
  expect(
    z
      .looseObject({ a: z.array(z.unknown()) })
      .parse(JSON.parse(readFileSync(join(f.ws.root, 'data.json'), 'utf8'))).a[1],
  ).toBe(3)
  expect(jsonSort(f.ws, ['data.json'], true)).toEqual([])
})
it('JSON sorting excludes package metadata and commented editor configuration', () => {
  const f = setup({
    'package.json': '{"z":1,"a":2}',
    '.vscode/settings.json': '{//comment\n"z":1}',
  })
  expect(jsonSort(f.ws, ['package.json', '.vscode/settings.json'], true)).toEqual([])
})
it('invalid JSON is reported without overwriting the file', () => {
  const f = setup({ 'bad.json': '{bad' })
  expect(jsonSort(f.ws, ['bad.json'], false)).toEqual(['bad.json: not plain JSON'])
  expect(readFileSync(join(f.ws.root, 'bad.json'), 'utf8')).toBe('{bad')
})
