// What a package's config asks of its suite: the 100% bar, and the preload in every Bun child.
import { afterEach, expect, it, vi } from 'vitest'

import { packageConfig } from '../src/config.ts'

afterEach(() => {
  vi.unstubAllEnvs()
})

const coverageOf = (config: ReturnType<typeof packageConfig>) => {
  const coverage = config.test?.coverage
  if (coverage === undefined || !('thresholds' in coverage)) {
    throw new Error('no coverage thresholds')
  }
  return coverage
}

it('holds a suite to 100% on every measure', () => {
  const full = coverageOf(packageConfig({ setupFiles: [] })).thresholds
  expect(full).toEqual({ statements: 100, branches: 100, functions: 100, lines: 100 })
})

it('holds a package that names floors to them, and to 100% on the measures it leaves out', () => {
  const floored = coverageOf(packageConfig({ setupFiles: [], floors: { branches: 75 } })).thresholds
  expect(floored).toEqual({ statements: 100, branches: 75, functions: 100, lines: 100 })
})

it('leaves out of coverage only the files a package names', () => {
  expect(coverageOf(packageConfig({ setupFiles: [] })).exclude).toEqual([])
  const named = packageConfig({ setupFiles: [], unmeasured: ['src/a.ts'] })
  expect(coverageOf(named).exclude).toEqual(['src/a.ts'])
})

it('keeps the Bun options the suite started with, adding the preload', () => {
  vi.stubEnv('BUN_OPTIONS', '--smol')
  const options = packageConfig({ setupFiles: [] }).test?.env?.['BUN_OPTIONS'] ?? ''
  expect(options).toMatch(/^--smol --preload \S+child-coverage\.ts$/u)
})

it('gives the children only the preload when the suite started with no Bun options', () => {
  vi.stubEnv('BUN_OPTIONS', undefined)
  const options = packageConfig({ setupFiles: [] }).test?.env?.['BUN_OPTIONS'] ?? ''
  expect(options).toMatch(/^--preload \S+child-coverage\.ts$/u)
})

it("leaves out the test files a package names, and Vitest's own defaults", () => {
  const excluded = packageConfig({ setupFiles: [], exclude: ['tests/tarball.test.ts'] }).test
    ?.exclude
  expect(excluded).toEqual(expect.arrayContaining(['tests/tarball.test.ts', '**/node_modules/**']))
  expect(packageConfig({ setupFiles: [] }).test?.exclude).not.toContain('tests/tarball.test.ts')
})
