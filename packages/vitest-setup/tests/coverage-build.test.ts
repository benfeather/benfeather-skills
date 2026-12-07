// The build a child runs a source file as, and the source map back to the file.
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

import { buildForCoverage, sourceMap } from '../src/coverage-build.ts'

const fixture = (file: string): string =>
  fileURLToPath(new URL(`fixtures/${file}`, import.meta.url))

describe('buildForCoverage', () => {
  it('builds a script Bun runs as written, its imports untouched', async () => {
    const { code } = await buildForCoverage(fixture('demo/src/cli.ts'))
    expect(code.startsWith('// @bun')).toBe(true)
    expect(code).toContain('./parity.ts')
  })

  it('maps the build back to the source file alone', async () => {
    const path = fixture('demo/src/parity.ts')
    const { map } = await buildForCoverage(path)
    expect(map.sources).toEqual([`file://${path}`])
    expect(JSON.parse(map.toString())).toMatchObject({ version: 3, sources: map.sources })
    expect(map.toUrl()).toMatch(/^data:application\/json;base64,/u)
  })

  it('refuses a file Bun builds into no script', async () => {
    await expect(buildForCoverage(fixture('style/plain.css'))).rejects.toThrow(/no script/u)
  })
})

describe('sourceMap', () => {
  it.each([
    null,
    {},
    { mappings: 'A', names: [1], sourcesContent: [] },
    { mappings: 'A', names: [] },
  ])('refuses %j as a source map', (parsed) => {
    expect(() => sourceMap('/p/src/a.ts', parsed)).toThrow(/source map/u)
  })
})
