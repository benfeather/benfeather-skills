// A real Bun child run under the preload, read back as Istanbul coverage of the sources.
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { runsOf, scriptsOf, writeChildCoverage } from '../src/child-files.ts'
import { childReport } from '../src/child-report.ts'
import { buildForCoverage } from '../src/coverage-build.ts'

const source = (file: string): string => fileURLToPath(new URL(file, import.meta.url))
const preload = source('../src/child-coverage.ts')
const cli = source('fixtures/demo/src/cli.ts')
const parity = source('fixtures/demo/src/parity.ts')
// The lines of parity.ts's two arms, found by their text
const lineOf = (text: string): number =>
  readFileSync(parity, 'utf8')
    .split('\n')
    .findIndex((line) => line.includes(text)) + 1
const even = lineOf("return 'even'")
const odd = lineOf("return 'odd'")

let directory: string
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'child-report-'))
})
afterEach(() => {
  rmSync(directory, { recursive: true, force: true })
})

// The child gets only this test's preload and folder, none of the suite's environment
const runChild = (value: string, cwd = process.cwd()): string => {
  const child = Bun.spawnSync([process.execPath, '--preload', preload, cli, value], {
    env: { BUN_CHILD_COVERAGE: directory },
    cwd,
  })
  return child.stdout.toString()
}

describe('childReport', () => {
  it('reads the arm a child ran as hit and the arm it skipped as missed', async () => {
    expect(runChild('3')).toBe('odd')
    const report = await childReport(directory, () => true)
    const counts = report.fileCoverageFor(parity).getLineCoverage()
    expect(counts[odd]).toBeGreaterThan(0)
    expect(counts[even]).toBe(0)
  })

  it('reads a child run from another folder at the same lines', async () => {
    expect(runChild('3', tmpdir())).toBe('odd')
    const report = await childReport(directory, () => true)
    const counts = report.fileCoverageFor(parity).getLineCoverage()
    expect(counts[odd]).toBeGreaterThan(0)
    expect(counts[even]).toBe(0)
  })

  it("adds up every child's runs of a file", async () => {
    runChild('3')
    runChild('4')
    const report = await childReport(directory, () => true)
    const counts = report.fileCoverageFor(parity).getLineCoverage()
    expect(counts[even]).toBeGreaterThan(0)
    expect(counts[odd]).toBeGreaterThan(0)
  })

  it('leaves out a file the package does not count', async () => {
    runChild('3')
    const report = await childReport(directory, (path) => path !== cli)
    expect(report.files()).toEqual([parity])
  })

  it('reads a folder no child wrote to as no coverage', async () => {
    const report = await childReport(join(directory, 'missing'), () => true)
    expect(report.files()).toEqual([])
  })

  it('passes over the file of a child killed as it wrote', async () => {
    runChild('3')
    writeFileSync(join(directory, '1-1.json.part'), '{"runs":[{"cov')
    const report = await childReport(directory, () => true)
    expect(report.files()).toContain(parity)
  })

  it('writes nothing for a child that never had the variable', () => {
    Bun.spawnSync([process.execPath, '--preload', preload, cli, '3'], {
      env: {},
    })
    expect(readdirSync(directory)).toEqual([])
  })
})

describe('writeChildCoverage', () => {
  it('keeps only the scripts the child ran as their coverage builds, each with its build', async () => {
    const built = pathToFileURL(parity).href
    const script = (url: string) => ({ scriptId: '1', url, functions: [] })
    const build = await buildForCoverage(parity)
    writeChildCoverage(
      directory,
      { result: [script(built), script('file:///other/src/b.ts')] },
      new Map([[built, build]]),
    )
    const [written] = readdirSync(directory)
    const runs = runsOf(JSON.parse(readFileSync(join(directory, written ?? ''), 'utf8')))
    expect(runs).toEqual([
      { coverage: script(built), code: build.code, map: JSON.parse(build.map.toString()) },
    ])
  })
})

describe('scriptsOf', () => {
  it.each([null, 'text', { result: 'none' }, { result: [{ url: 1 }] }])(
    'refuses %j as a coverage result',
    (taken) => {
      expect(() => scriptsOf(taken)).toThrow(TypeError)
    },
  )
})

describe('runsOf', () => {
  const coverage = { scriptId: '1', url: 'file:///p/src/a.ts', functions: [] }
  it.each([
    {},
    { runs: 'none' },
    { runs: [{ coverage: { url: 1 }, code: '', map: {} }] },
    { runs: [{ coverage, map: {} }] },
    { runs: [{ coverage, code: '' }] },
  ])('refuses %j as a child coverage file', (written) => {
    expect(() => runsOf(written)).toThrow(TypeError)
  })
})

it('rejects a child file that is not a coverage result', async () => {
  writeFileSync(join(directory, '1-1.json'), '{}')
  await expect(childReport(directory, () => true)).rejects.toThrow(TypeError)
})
