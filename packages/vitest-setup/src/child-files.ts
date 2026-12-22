// The files a test run's Bun children write their coverage to, which the provider reads at the
// run's end: where they go, which sources they cover, and what each holds.
import { mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Profiler } from 'node:inspector'

import type { CoverageBuild } from './coverage-build.ts'

/** The variable that tells child-coverage.ts where to write; unset, it writes nothing. */
export const childCoverageVariable = 'BUN_CHILD_COVERAGE'

/** The files whose coverage counts: a package's own sources, never a dependency's. */
export const measured = /^(?!.*\/node_modules\/).*\/src\/.+\.ts$/u

/**
 * The folder a package's Bun children write their coverage to.
 * @param root - The package's folder, Vitest's root.
 * @returns The folder, beside the package's coverage report.
 */
export const childCoverageDirectory = (root: string): string => join(root, '.tmp', 'child-coverage')

/**
 * A child's coverage of one source file, with the build it ran: the coverage's offsets are offsets
 * into that build's code, which differs from a build made elsewhere (Bun names the file in it
 * relative to the working folder).
 */
export interface ChildRun {
  readonly coverage: Profiler.ScriptCoverage
  readonly code: string
  /** The build's source map, as parsed JSON; coverage-build.ts's sourceMap reads it. */
  readonly map: unknown
}

const field = (value: unknown, name: string): unknown =>
  typeof value === 'object' && value !== null ? Reflect.get(value, name) : undefined

const isScript = (value: unknown): value is Profiler.ScriptCoverage =>
  typeof field(value, 'url') === 'string' && Array.isArray(field(value, 'functions'))

const isRun = (value: unknown): value is ChildRun =>
  isScript(field(value, 'coverage')) &&
  typeof field(value, 'code') === 'string' &&
  field(value, 'map') !== undefined

/**
 * Reads the scripts out of a `Profiler.takePreciseCoverage` result.
 * @param taken - The result.
 * @returns Its script coverages.
 */
export function scriptsOf(taken: unknown): Profiler.ScriptCoverage[] {
  const result = field(taken, 'result')
  if (!Array.isArray(result) || !result.every((script) => isScript(script))) {
    throw new TypeError('a coverage result holds no list of script coverages')
  }
  return result
}

/**
 * Reads the runs out of a child's coverage file.
 * @param written - The file's contents, parsed.
 * @returns Each source file's coverage with the build it ran.
 */
export function runsOf(written: unknown): ChildRun[] {
  const runs = field(written, 'runs')
  if (!Array.isArray(runs) || !runs.every((run) => isRun(run))) {
    throw new TypeError('a child coverage file holds no list of runs')
  }
  return runs
}

/**
 * Whether `name`, in a run's folder, is a child's whole coverage: a child killed as it writes leaves
 * its file under another name.
 * @param name - The file's name.
 * @returns Whether to read it.
 */
export const isWhole = (name: string): boolean => name.endsWith('.json')

/**
 * Writes a child's coverage of the files it ran as their coverage builds into the run's folder, a
 * file per child, each with its build. Any other script's offsets would match no build.
 * @param directory - The run's folder.
 * @param taken - The child's `Profiler.takePreciseCoverage` result.
 * @param built - The build of each file the child ran as one, by the file's URL.
 */
export function writeChildCoverage(
  directory: string,
  taken: unknown,
  built: ReadonlyMap<string, CoverageBuild>,
): void {
  const runs = scriptsOf(taken).flatMap((coverage): ChildRun[] => {
    const build = built.get(coverage.url)
    return build === undefined ? [] : [{ coverage, code: build.code, map: build.map }]
  })
  mkdirSync(directory, { recursive: true })
  const path = join(directory, `${process.pid}-${Date.now()}.json`)
  writeFileSync(`${path}.part`, JSON.stringify({ runs }))
  renameSync(`${path}.part`, path)
}
